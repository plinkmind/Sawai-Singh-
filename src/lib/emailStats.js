// Numbers and advice for the Email performance page (no React, so they can be tested).

const n = (v) => Number(v ?? 0);
export const pct = (part, whole) => (n(whole) ? Math.round((n(part) / n(whole)) * 100) : 0);

// Plain-language advice from the numbers
export function emailHints(t, steps, tracking) {
  const out = [];
  const first = steps.find((s) => s.step === 'first');
  if (!tracking) out.push({ warn: true, text: 'Open tracking is off, so "opened" stays at 0. Turn it on in Bot knowledge → Autopilot → Email open tracking.' });
  if (n(t.sent) >= 20 && pct(t.bounced, t.sent) > 5) out.push({ warn: true, text: `${pct(t.bounced, t.sent)}% of emails bounced. Above 5% hurts your sender reputation — keep "Only keep results with a contact" on and check email verification on Find clients.` });
  if (tracking && first && n(first.sent) >= 20 && pct(first.opened, first.sent) < 20) out.push({ text: `Only ${pct(first.opened, first.sent)}% open the first email. Try shorter subject lines that name their organisation — see which subjects work best below.` });
  if (n(t.contacted) >= 20 && pct(t.replied, t.contacted) < 3) out.push({ text: `${pct(t.replied, t.contacted)}% reply. Make the first line about them (their tender, their school) and end with one easy question.` });
  if (n(t.replied) >= 5 && pct(t.booked, t.replied) < 25) out.push({ text: 'People reply but few book a call. Check the Inbox — the bot may need FAQs for the questions they ask before booking.' });
  if (!out.length && n(t.sent)) out.push({ text: 'No obvious problem in this period. Compare offerings below to see where to focus.' });
  return out;
}
