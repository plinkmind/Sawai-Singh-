import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderEmail, signatureLines } from '../supabase/functions/_shared/emailTemplate.ts';

const settings = { company_name: 'PlinkMind', signer_name: 'Sawai Singh', signer_title: 'Business Development', website: 'https://plinkmind.world', contact_phone: '+91 98290 00000' };

test('signature uses the real person, title, company and contact line', () => {
  assert.deepEqual(signatureLines(settings), ['Sawai Singh', 'Business Development', 'PlinkMind', 'plinkmind.world · +91 98290 00000']);
});

test('falls back to sender name when no signer is set', () => {
  assert.equal(signatureLines({ company_name: 'PlinkMind', sender_name: 'Nikita' })[0], 'Nikita');
});

test('html escapes client text and text version has the signature', () => {
  const { html, text } = renderEmail({ paragraphs: ['Hello Ravi,', 'We saw <script>alert(1)</script> your tender.'], settings });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(text.includes('Sawai Singh\nBusiness Development'));
  assert.ok(text.startsWith('Hello Ravi,'));
});

test('logo only when logo_url is set', () => {
  assert.ok(!renderEmail({ paragraphs: ['Hi'], settings }).html.includes('<img'));
  assert.ok(renderEmail({ paragraphs: ['Hi'], settings: { ...settings, logo_url: 'https://x.y/logo.png' } }).html.includes('<img src="https://x.y/logo.png"'));
});

test('call-to-action and opt-out appear in both versions', () => {
  const { html, text } = renderEmail({ paragraphs: ['Hi'], settings, cta: { label: 'Pick a time', url: 'https://app/chat?x=1&y=2' }, optOut: true });
  assert.ok(html.includes('href="https://app/chat?x=1&amp;y=2"'));
  assert.ok(text.includes('Pick a time: https://app/chat?x=1&y=2'));
  assert.ok(/reply "no"/i.test(text));
  assert.ok(/reply &quot;no&quot;/i.test(html));
});
