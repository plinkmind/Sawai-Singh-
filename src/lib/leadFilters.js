// Filtering for the Leads pipeline (kept separate so it can be tested).
//
// owner: ''      → everyone
//        'me'    → assigned to the signed-in person
//        'none'  → nobody assigned
//        email   → that team member

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export function matchesOwner(lead, owner, me) {
  if (!owner) return true;
  if (owner === 'none') return !String(lead.assigned_to ?? '').trim();
  if (owner === 'me') return !!me && same(lead.assigned_to, me);
  return same(lead.assigned_to, owner);
}

export function filterLeads(leads, { q = '', offering = '', owner = '', me = '', temp = '' } = {}) {
  const s = q.trim().toLowerCase();
  return leads.filter((l) =>
    (!offering || l.offering_id === offering) &&
    matchesOwner(l, owner, me) &&
    (!temp || l.temperature === temp) &&
    (!s || [l.name, l.phone, l.email, l.organization, l.city, l.interest, l.assigned_to].some((v) => v?.toLowerCase().includes(s))));
}

// Patch for moving one or many leads to a stage
export function stagePatch(stage, reason) {
  const patch = { stage };
  if ((stage === 'won' || stage === 'lost') && reason && reason.trim()) patch.close_reason = reason.trim().slice(0, 500);
  return patch;
}
