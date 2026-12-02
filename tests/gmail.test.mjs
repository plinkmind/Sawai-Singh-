import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, buildMime, headerOf, messageText, fromB64url, plainAddress } from '../supabase/functions/_shared/gmail.ts';

test('b64url round-trips UTF-8 without + / or =', () => {
  const s = 'नमस्ते ✓ ~~~??>>';
  const enc = b64url(s);
  assert.ok(!/[+/=]/.test(enc));
  assert.equal(fromB64url(enc), s);
});

test('MIME: html + text alternative, encoded subject, threading headers', () => {
  const raw = buildMime({ from: 'a@gmail.com', fromName: 'Sawai Singh', to: 'b@school.in', subject: 'VR lab — Barmer', html: '<p>Hi</p>', text: 'Hi', inReplyTo: '<x@mail.gmail.com>', references: '<x@mail.gmail.com>' });
  assert.match(raw, /Content-Type: multipart\/alternative; boundary="([^"]+)"/);
  assert.match(raw, /^Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/m);
  assert.match(raw, /^In-Reply-To: <x@mail\.gmail\.com>$/m);
  assert.match(raw, /^From: "Sawai Singh" <a@gmail\.com>$/m);
  assert.ok(raw.includes('Content-Type: text/plain; charset="UTF-8"'));
  assert.ok(raw.includes('Content-Type: text/html; charset="UTF-8"'));
});

test('MIME: no threading headers when none given; plain ASCII subject stays readable', () => {
  const raw = buildMime({ from: 'a@gmail.com', fromName: 'A', to: 'b@x.in', subject: 'Hello', html: '<p>x</p>', text: 'x' });
  assert.ok(!/In-Reply-To/.test(raw));
  assert.match(raw, /^Subject: Hello$/m);
});

const part = (mimeType, text) => ({ mimeType, body: { data: b64url(text) } });

test('messageText prefers text/plain inside nested parts', () => {
  const payload = { mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/alternative', parts: [part('text/html', '<p>HTML version</p>'), part('text/plain', 'Plain version')] }] };
  assert.equal(messageText(payload), 'Plain version');
});

test('messageText falls back to HTML without tags', () => {
  const payload = { mimeType: 'text/html', body: { data: b64url('<div>Yes, <b>interested</b>.<br>Call me</div><style>p{}</style>') } };
  assert.equal(messageText(payload), 'Yes, interested.\nCall me');
});

test('headerOf is case-insensitive; plainAddress reads "Name <x@y>"', () => {
  const payload = { headers: [{ name: 'FROM', value: 'Ravi Kumar <Ravi@School.in>' }] };
  assert.equal(headerOf(payload, 'From'), 'Ravi Kumar <Ravi@School.in>');
  assert.equal(plainAddress('Ravi Kumar <Ravi@School.in>'), 'ravi@school.in');
  assert.equal(plainAddress('ravi@school.in'), 'ravi@school.in');
});

test('MIME with an attachment is multipart/mixed and carries the file', () => {
  const raw = buildMime({ from: 'a@gmail.com', fromName: 'A', to: 'b@x.in', subject: 'Call', html: '<p>x</p>', text: 'x', attachments: [{ name: 'invite.ics', content: 'QkVHSU46VkNBTEVOREFS' }] });
  assert.match(raw, /Content-Type: multipart\/mixed; boundary=/);
  assert.match(raw, /Content-Type: text\/calendar; method=REQUEST; charset=UTF-8; name="invite.ics"/);
  assert.ok(raw.includes('QkVHSU46VkNBTEVOREFS'));
  assert.ok(raw.includes('multipart/alternative'));
});
