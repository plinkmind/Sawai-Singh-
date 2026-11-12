import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../src/lib/csv.js';
import { gmailComposeUrl, isGmailAddress } from '../src/lib/gmail.js';

test('csvCell quotes and escapes', () => {
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(['x', 'y']), '"x, y"');
});

test('csvCell neutralises spreadsheet formulas', () => {
  for (const bad of ['=HYPERLINK("http://evil")', '@SUM(1)', '+cmd|calc', '-2+3+cmd']) {
    assert.ok(csvCell(bad).startsWith(`"'`), bad);
  }
});

test('csvCell keeps phone numbers as typed', () => {
  for (const phone of ['+91 98290 12345', '+91-98290-12345', '+91 (141) 234-5678', '-5']) {
    assert.equal(csvCell(phone), `"${phone}"`, phone);
  }
});

test('toCsv uses CRLF rows', () => {
  const out = toCsv([{ header: 'N', value: (r) => r.n }], [{ n: 1 }, { n: 2 }]);
  assert.equal(out, '"N"\r\n"1"\r\n"2"');
});

test('gmail link stays under Gmail\'s length limit', () => {
  const url = gmailComposeUrl({ to: 'a@b.in', subject: 'Hi', body: 'x'.repeat(10000) });
  assert.ok(url.length <= 1900);
  assert.ok(url.startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=a%40b.in'));
  assert.equal(isGmailAddress(' Someone@GoogleMail.com '), true);
  assert.equal(isGmailAddress('a@school.in'), false);
});
