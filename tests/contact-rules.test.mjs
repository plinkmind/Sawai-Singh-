// The rules that decide who the app keeps and who the Autopilot emails.
// A bug here means emailing the wrong people (or nobody), so it's tested first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasUsableContact, isSendable, findEmails, findPhones, pickEmail, domainOf, osmKindsFor } from '../supabase/functions/finder/prospects.ts';
import { extractContacts } from '../supabase/functions/finder/match.ts';
import { extractEmail } from '../supabase/functions/finder/smart.ts';

test('hasUsableContact: email or phone counts, invalid email does not', () => {
  assert.equal(hasUsableContact({ email: 'principal@school.in', email_status: 'verified' }), true);
  assert.equal(hasUsableContact({ email: 'principal@school.in', email_status: null }), true);
  assert.equal(hasUsableContact({ email: 'x@dead.in', email_status: 'invalid' }), false);
  assert.equal(hasUsableContact({ phone: '+91 98290 12345' }), true);
  assert.equal(hasUsableContact({ phone: '12345' }), false);
  assert.equal(hasUsableContact({ email: 'x@dead.in', email_status: 'invalid', phone: '0141 2345678' }), true);
  assert.equal(hasUsableContact({}), false);
});

test('isSendable: only verified or domain_ok are emailed automatically', () => {
  assert.equal(isSendable('verified'), true);
  assert.equal(isSendable('domain_ok'), true);
  for (const s of ['risky', 'invalid', 'unchecked', null, undefined, '']) assert.equal(isSendable(s), false, String(s));
});

test('findEmails: decodes obfuscation, drops junk addresses', () => {
  const html = `<a href="mailto:Info@DPSJaipur.org">mail</a> principal [at] dpsjaipur [dot] org
    noreply@dpsjaipur.org logo@2x.png user@example.com`;
  const got = findEmails(html);
  assert.ok(got.includes('info@dpsjaipur.org'));
  assert.ok(got.includes('principal@dpsjaipur.org'));
  assert.ok(!got.some((e) => e.startsWith('noreply')));
  assert.ok(!got.some((e) => e.endsWith('.png')));
  assert.ok(!got.some((e) => e.includes('example.')));
});

test('findPhones: Indian mobiles and landlines', () => {
  const got = findPhones('<p>Call +91 98290 12345 or 0141-2345678</p>');
  assert.ok(got.includes('+919829012345'));
  assert.ok(got.some((p) => p.endsWith('1412345678')));
});

test('pickEmail: own-domain role address beats a random Gmail', () => {
  assert.equal(pickEmail(['rahul123@gmail.com', 'principal@dps.org', 'news@other.com'], 'dps.org'), 'principal@dps.org');
  assert.equal(pickEmail([], 'dps.org'), null);
});

test('domainOf strips www and bad URLs give ""', () => {
  assert.equal(domainOf('https://www.DPS.org/contact'), 'dps.org');
  assert.equal(domainOf('not a url'), '');
});

test('extractContacts (tender/news text): ignores image file names that look like emails', () => {
  const r = extractContacts('Banner logo@2x.png — contact the office on 98290 12345');
  assert.equal(r.email, null);
  assert.equal(r.phone, '9829012345');
  assert.equal(extractContacts('Write to tenders@rajasthan.gov.in').email, 'tenders@rajasthan.gov.in');
  assert.equal(extractContacts('no-reply@portal.gov.in').email, null);
});

test('extractEmail (tender docs): skips portal helpdesk addresses', () => {
  assert.equal(extractEmail('Helpdesk: support@nic.in. Officer: ee.pwd@rajasthan.gov.in'), 'ee.pwd@rajasthan.gov.in');
  assert.equal(extractEmail('nothing here'), null);
  assert.equal(extractEmail('seal@2x.png then ee@pwd.gov.in'), 'ee@pwd.gov.in');
});

test('osmKindsFor recognises the main customer types', () => {
  for (const q of ['CBSE schools', 'engineering colleges', 'hospitals', 'hotels']) {
    assert.ok(osmKindsFor(q).length > 0, q);
  }
  assert.equal(osmKindsFor('mining companies').length, 0);
});
