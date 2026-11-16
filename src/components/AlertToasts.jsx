import { useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

// Short two-tone chime (no sound file needed). Browsers allow it after the first click on the page.
function chime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [[880, 0], [1320, 0.18]].forEach(([freq, at]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.4);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch { /* audio blocked */ }
}

function desktopNotify(title, body) {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      new Notification(title, { body, icon: '/logoplinkmind.jpeg' });
    }
  } catch { /* not supported */ }
}

const seenKey = 'pm_reminded_calls';
const readSeen = () => { try { return new Set(JSON.parse(sessionStorage.getItem(seenKey) ?? '[]')); } catch { return new Set(); } };
const saveSeen = (s) => { try { sessionStorage.setItem(seenKey, JSON.stringify([...s].slice(-200))); } catch { /* ignore */ } };

// Live alerts while the dashboard is open:
//  • every new row in "alerts" (call booked, call soon, new opportunities) → popup + chime
//  • calls starting within 30 minutes → popup, even if the server reminder isn't set up yet
export function useAlerts() {
  const [toasts, setToasts] = useState([]);
  const shown = useRef(new Set());

  const push = (t) => {
    if (shown.current.has(t.id)) return;
    shown.current.add(t.id);
    setToasts((list) => [...list.slice(-3), t]);
    chime();
    desktopNotify(t.title, t.body ?? '');
    if (!t.sticky) setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), 15000);
  };

  useEffect(() => {
    const ch = supabase
      .channel('alerts-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'alerts' }, ({ new: a }) => {
        // the server reminder and the in-browser reminder say the same thing — show it once
        if (a.kind === 'call_soon' && shown.current.has(`who:${String(a.title).split(': ').slice(1).join(': ')}`)) return;
        push({ id: a.id, title: a.title, body: a.body, link: a.link, sticky: a.kind !== 'info' });
      })
      .subscribe();

    const check = async () => {
      const now = Date.now();
      const { data } = await supabase.from('calls').select('id, name, organization, phone, scheduled_at, topic')
        .eq('status', 'scheduled')
        .gte('scheduled_at', new Date(now - 5 * 60000).toISOString())
        .lte('scheduled_at', new Date(now + 30 * 60000).toISOString());
      const seen = readSeen();
      for (const c of data ?? []) {
        const at = c.scheduled_at ? new Date(c.scheduled_at).getTime() : NaN;
        if (!Number.isFinite(at) || at - now > 31 * 60000 || now - at > 6 * 60000 || seen.has(c.id)) continue;
        seen.add(c.id);
        const mins = Math.max(0, Math.round((at - now) / 60000));
        const who = [c.name, c.organization].filter(Boolean).join(', ') || 'a lead';
        shown.current.add(`who:${who}`);
        push({ id: `soon:${c.id}`, title: `Call in ${mins} min: ${who}`, body: [c.phone, c.topic].filter(Boolean).join(' · '), link: '/meetings', sticky: true });
      }
      saveSeen(seen);
    };
    check();
    const t = setInterval(check, 60000);
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = (id) => {
    setToasts((list) => list.filter((x) => x.id !== id));
    if (typeof id === 'string' && !id.startsWith('soon:')) supabase.from('alerts').update({ read: true }).eq('id', id).then(() => {});
  };
  return { toasts, dismiss };
}

export default function AlertToasts({ toasts, onDismiss, onOpen }) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <BellRing size={18} className="toast-icon" />
          <button className="toast-main" onClick={() => onOpen(t)}>
            <b>{t.title}</b>
            {t.body && <span>{t.body}</span>}
          </button>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => onDismiss(t.id)}><X size={16} /></button>
        </div>
      ))}
    </div>
  );
}
