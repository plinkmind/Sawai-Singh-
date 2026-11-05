import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import Modal from './Modal';

// datetime-local <-> ISO helpers
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function Field({ field, value, onChange, options }) {
  const { key, label, type = 'text', placeholder, required, help } = field;
  let input;
  if (type === 'textarea') {
    input = <textarea rows={field.rows ?? 3} value={value ?? ''} placeholder={placeholder} required={required}
      onChange={(e) => onChange(key, e.target.value)} />;
  } else if (type === 'checkbox') {
    return (
      <label className="check">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(key, e.target.checked)} />
        <span>{label}</span>
      </label>
    );
  } else if (type === 'datetime') {
    input = <input type="datetime-local" required={required} value={toLocalInput(value)}
      onChange={(e) => onChange(key, e.target.value ? new Date(e.target.value).toISOString() : null)} />;
  } else if (type === 'select') {
    input = (
      <select value={value ?? ''} onChange={(e) => onChange(key, e.target.value || null)}>
        <option value="">—</option>
        {(options ?? field.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  } else if (type === 'multiselect') {
    const arr = value ?? [];
    input = (
      <div className="chips">
        {(options ?? []).map((o) => {
          const on = arr.includes(o.value);
          return (
            <button type="button" key={o.value} className={`chip ${on ? 'on' : ''}`}
              onClick={() => onChange(key, on ? arr.filter((x) => x !== o.value) : [...arr, o.value])}>
              {o.label}
            </button>
          );
        })}
      </div>
    );
  } else {
    input = <input type={type} value={value ?? ''} placeholder={placeholder} required={required}
      onChange={(e) => onChange(key, type === 'number' ? Number(e.target.value) : e.target.value)} />;
  }
  return (
    <label className="field">
      <span>{label}{required && ' *'}</span>
      {input}
      {help && <small className="muted">{help}</small>}
    </label>
  );
}

/**
 * Generic list + add/edit modal for a table.
 * props: table, title, subtitle, fields, defaults, orderBy, renderCard(row, optionsMap), optionSources
 *        embedded: true when shown inside another page (smaller title, no page padding)
 */
export default function CrudPage({ table, title, subtitle, fields, defaults = {}, orderBy = 'created_at', ascending = false, renderCard, optionSources = {}, embedded = false }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [options, setOptions] = useState({});

  const load = async () => {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) setError(error.message);
    setRows(data ?? []);
    setLoading(false);
  };

  useEffect(() => {
    load();
    (async () => {
      const out = {};
      for (const [key, src] of Object.entries(optionSources)) {
        const { data } = await supabase.from(src.table).select(`id, ${src.label}`).order(src.label);
        out[key] = (data ?? []).map((r) => ({ value: r.id, label: r[src.label] }));
      }
      setOptions(out);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table]);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const { id, created_at, ...payload } = editing;
    const q = id ? supabase.from(table).update(payload).eq('id', id) : supabase.from(table).insert(payload);
    const { error } = await q;
    if (error) return setError(error.message);
    setEditing(null);
    load();
  };

  const remove = async (row) => {
    if (!confirm('Delete this item? This cannot be undone.')) return;
    const { error } = await supabase.from(table).delete().eq('id', row.id);
    if (error) return alert(error.message);
    load();
  };

  return (
    <div className={embedded ? 'embedded-list' : 'page'}>
      <div className="page-head">
        <div>
          {embedded ? <h2 className="card-title" style={{ margin: 0 }}>{title}</h2> : <h1>{title}</h1>}
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        <button className="btn primary" onClick={() => setEditing({ ...defaults })}><Plus size={16} /> Add</button>
      </div>

      {error && !editing && <div className="error">{error}</div>}
      {loading ? <p className="muted">Loading…</p> : rows.length === 0 ? (
        <div className="empty">Nothing here yet. Click <b>Add</b> to create the first one.</div>
      ) : (
        <div className="grid-cards">
          {rows.map((r) => (
            <div key={r.id} className="card item-card">
              {renderCard(r, options)}
              <div className="card-actions">
                <button className="btn ghost sm" onClick={() => setEditing({ ...r })}><Pencil size={14} /> Edit</button>
                <button className="btn ghost sm danger" onClick={() => remove(r)}><Trash2 size={14} /> Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <Modal title={editing.id ? `Edit` : `Add`} onClose={() => setEditing(null)}
          footer={<>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" form="crud-form">Save</button>
          </>}>
          <form id="crud-form" onSubmit={save}>
            {fields.map((f) => (
              <Field key={f.key} field={f} value={editing[f.key]} options={options[f.key]}
                onChange={(k, v) => setEditing((p) => ({ ...p, [k]: v }))} />
            ))}
            {error && <div className="error">{error}</div>}
          </form>
        </Modal>
      )}
    </div>
  );
}
