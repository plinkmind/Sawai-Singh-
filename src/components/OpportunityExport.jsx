// "Download CSV" dialog on the Opportunities page.
// Pick what to export, then the file downloads with email, phone and a Gmail link per contact.
import { useState } from 'react';
import { Download, Mail, Phone, FileSpreadsheet } from 'lucide-react';
import Modal from './Modal';
import { exportOpportunitiesCsv, LIST_TABS } from '../finder/opportunityData';

export default function OpportunityExport({ tab, offeringId, offeringName, minScore, search = '', selectedIds, shownCount, context, onClose, onDone }) {
  const tabLabel = LIST_TABS.find((t) => t.key === tab)?.label ?? 'New';
  const filters = [offeringName, minScore ? `${minScore}%+ match` : '', search ? `“${search}”` : ''].filter(Boolean).join(', ');

  const [scope, setScope] = useState(selectedIds.length ? 'selected' : 'tab');
  const [contactOnly, setContactOnly] = useState(true); // a contact list is only useful with contacts
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choices = [
    selectedIds.length > 0 && {
      key: 'selected',
      title: `Selected opportunities (${selectedIds.length})`,
      hint: 'Only the cards you ticked.',
    },
    {
      key: 'tab',
      title: `This tab: ${tabLabel}${filters ? ` · ${filters}` : ''}`,
      hint: `What you see now (${shownCount} on screen). Includes rows beyond the first 200.`,
    },
    {
      key: 'all',
      title: 'All opportunities',
      hint: 'Every tab: New, Bot talking, Contacted, Waste and Not relevant. Deleted ones are left out.',
    },
  ].filter(Boolean);

  const download = async () => {
    setBusy(true);
    setError('');
    try {
      const count = await exportOpportunitiesCsv(
        { scope, tab, offeringId, minScore, search, ids: selectedIds, contactOnly },
        context,
      );
      if (!count) {
        setError(contactOnly
          ? 'Nothing to download: none of these opportunities has an email or phone number. Untick "Only with contact details" to export them anyway.'
          : 'Nothing to download here.');
        return;
      }
      onDone(count);
    } catch (err) {
      setError(`Could not export: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Download opportunities (CSV)" onClose={onClose}
      footer={<>
        <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
        <button className="btn primary" type="button" onClick={download} disabled={busy}>
          <Download size={16} /> {busy ? 'Preparing…' : 'Download CSV'}
        </button>
      </>}>
      <p className="small muted" style={{ marginTop: 0 }}>Opens in Excel, Google Sheets or Numbers.</p>

      <div className="export-choices" role="radiogroup" aria-label="What to export">
        {choices.map((c) => (
          <label key={c.key} className={`export-choice ${scope === c.key ? 'on' : ''}`}>
            <input type="radio" name="export-scope" checked={scope === c.key} onChange={() => setScope(c.key)} />
            <span>
              <b>{c.title}</b>
              <small className="muted">{c.hint}</small>
            </span>
          </label>
        ))}
      </div>

      <label className="check" style={{ marginTop: 14 }}>
        <input type="checkbox" checked={contactOnly} onChange={(e) => setContactOnly(e.target.checked)} />
        <span>Only with contact details (an email or a phone number)</span>
      </label>

      <div className="export-cols">
        <div className="small"><FileSpreadsheet size={14} className="inline-icon" /> <b>Columns in the file</b></div>
        <div className="chips">
          <span className="chip static on">Organisation</span>
          <span className="chip static on">Contact name &amp; role</span>
          <span className="chip static on"><Mail size={11} className="inline-icon" /> Email</span>
          <span className="chip static on"><Phone size={11} className="inline-icon" /> Phone</span>
          <span className="chip static on">Open in Gmail link</span>
          <span className="chip static">Match %</span>
          <span className="chip static">Offering</span>
          <span className="chip static">Status</span>
          <span className="chip static">Budget &amp; deadline</span>
          <span className="chip static">Source &amp; link</span>
          <span className="chip static">Summary</span>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          The <b>Open in Gmail</b> link opens a ready-to-send email to that contact, already written for the opportunity.
          Nothing is sent until you press Send in Gmail.
        </p>
      </div>

      {error && <div className="error" style={{ marginTop: 12, marginBottom: 0 }}>{error}</div>}
    </Modal>
  );
}
