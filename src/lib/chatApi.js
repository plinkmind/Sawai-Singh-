import { CHAT_URL, SUPABASE_KEY } from './supabase';

// One visitor id per browser, shared by the chat widget and the marketing pages,
// so a form on the website and a later chat land on the same lead.
export function getVisitorId() {
  const make = () => `v-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now()}`;
  try {
    let id = localStorage.getItem('pm_visitor_id');
    if (!id) { id = make(); localStorage.setItem('pm_visitor_id', id); }
    return id;
  } catch {
    if (!window.__pmVisitor) window.__pmVisitor = make();
    return window.__pmVisitor;
  }
}

// The organisation this chat belongs to: ?org=… in the page address (the widget
// code adds it). Without it the chat belongs to the first organisation, as before.
export function chatOrg() {
  try { return new URLSearchParams(window.location.search).get('org') || undefined; } catch { return undefined; }
}

export async function callChat(body) {
  const res = await fetch(CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ org: chatOrg(), ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}
