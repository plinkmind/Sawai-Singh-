// 2.5: only important opportunities. These are the kind of items the old rules saved by the hundred.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreItem, hasBuyingIntent } from '../supabase/functions/finder/match.ts';
import { feedbackInput, feedbackEmail } from '../supabase/functions/notify/feedback.ts';

const offerings = [
  { id: 'edu', name: 'Education by XR / VR / AR', category: 'Education' },
  { id: 'drone', name: 'Drone services', category: 'Drone' },
  { id: 're', name: '360 virtual tours', category: 'Real estate' },
  { id: 'def', name: 'Defence training simulators', category: 'Defence' },
  { id: 'xr', name: 'AR and VR apps', category: 'VR / XR' },
];
const MIN = 55;
const passes = (title, summary = '') => scoreItem(title, summary, offerings).score >= MIN;

test('news, jobs and announcements no longer pass, however many matching words they have', () => {
  for (const [t, s] of [
    ['Government school students in Jaipur get new classrooms', 'The education department said the budget for schools was increased.'],
    ['Minister inaugurates VR lab at Kendriya Vidyalaya', 'The lab was set up by a private company under CSR.'],
    ['Indian Army conducts training exercise in Rajasthan', 'Soldiers and troops took part in tactical drills.'],
    ['Property prices rise in Pune; builders launch new projects', 'Real estate developer announced a township.'],
    ['Hospital in Delhi hiring nurses and doctors', 'Recruitment for medical staff, salary negotiable.'],
    ['VR lab contract awarded to XYZ Pvt Ltd', 'The tender was awarded to the L1 bidder.'],
    ['AR/VR market to reach $50 billion by 2030', 'CAGR of 30%, says market report.'],
    ['Drone show lights up Republic Day celebrations', 'Thousands of drones formed patterns in the sky.'],
    ['College admission open for B.Tech in AR VR', 'Apply for the course before June.'],
  ]) assert.equal(passes(t, s), false, t);
});

test('real buying requests still pass', () => {
  for (const [t, s] of [
    ['E-tender for supply and installation of VR lab in 20 government schools', 'Last date 15 January. EMD Rs 50,000.'],
    ['Request for proposal: 360 virtual tour of our new campus', 'We invite agencies to quote.'],
    ['Tender for aerial survey using drones for district land records', ''],
    ['Looking for a company to build an AR app for our museum', 'Budget flexible, please send portfolio.'],
    ['NIT: procurement of firing simulator for police training academy', ''],
  ]) assert.equal(passes(t, s), true, t);
});

test('everyday words alone are not a match: a story about schools is not about VR labs', () => {
  assert.equal(scoreItem('Tender for school furniture and blackboards', 'Supply of desks for government schools', offerings).offering_id, null);
  assert.equal(scoreItem('Hospital needs ambulance services', 'Tender for ambulances', offerings).offering_id, null);
});

test('a tender named in the title survives news words; jobs and finished awards never do', () => {
  assert.equal(passes('Municipal Corporation announces tender for drone survey of city', ''), true);
  assert.equal(hasBuyingIntent('Launched: new VR headset for gamers'), false);
  assert.equal(hasBuyingIntent('Vacancy: looking for a VR developer, salary 6 LPA'), false);
  assert.equal(hasBuyingIntent('We need a vendor for a 3D walkthrough of our project'), true);
});

test('feedback: checks the kind and the message, keeps the page only if it is an app path', () => {
  assert.deepEqual(feedbackInput({ kind: 'problem', message: '  The export button does nothing  ', page: '/opportunities?tab=new', rating: 4 }),
    { kind: 'problem', message: 'The export button does nothing', page: '/opportunities?tab=new', rating: 4 });
  assert.match(feedbackInput({ kind: 'spam', message: 'hello' }).error, /kind/);
  assert.match(feedbackInput({ kind: 'idea', message: 'a' }).error, /few words/);
  assert.equal(feedbackInput({ kind: 'idea', message: 'Nice app', page: 'javascript:alert(1)', rating: 9 }).page, null);
  assert.equal(feedbackInput({ kind: 'idea', message: 'Nice app', rating: 9 }).rating, null);
  assert.equal(feedbackInput({ kind: 'idea', message: 'x'.repeat(5000) }).message.length, 4000);
});

test('feedback email to the owner names the company, the person and the page', () => {
  const m = feedbackEmail({ kind: 'problem', message: 'Export is broken\nIt shows a blank file', page: '/leads', rating: 2 }, { company: 'Acme Drones', name: 'Ravi', email: 'ravi@acme.in' });
  assert.equal(m.subject, 'Problem from Acme Drones: Export is broken');
  assert.match(m.text, /By: Ravi <ravi@acme\.in>/);
  assert.match(m.text, /Rating: ★★☆☆☆ \(2\/5\)/);
  assert.match(m.text, /Page: \/leads/);
});

import { closedAlready } from '../supabase/functions/finder/smart.ts';
test('a tender whose last date has passed is skipped; an open one or one without a date is kept', () => {
  const now = Date.UTC(2026, 11, 23);
  assert.equal(closedAlready('E-tender for VR lab. Last date: 10/12/2026 at 5:00 pm', now), true);
  assert.equal(closedAlready('Bid end date 15-Jan-2027. Supply of drones.', now), false);
  assert.equal(closedAlready('Tender for drone survey, published 01/12/2026', now), false);
  assert.equal(closedAlready('Looking for a 3D walkthrough vendor', now), false);
});
