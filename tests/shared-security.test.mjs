import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeEqual, corsOrigin, allowedOrigins, webhookKey, validWebhookKey, clientIp, isCronRequest } from '../supabase/functions/_shared/security.ts';

test('safeEqual', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', ''), false);
  assert.equal(safeEqual(null, 'a'), false);
});

test('CORS: open when unset, locked when set', () => {
  assert.equal(corsOrigin('https://x.com', []), '*');
  const allowed = allowedOrigins('https://sales.plinkmind.world/, http://localhost:5173');
  assert.deepEqual(allowed, ['https://sales.plinkmind.world', 'http://localhost:5173']);
  assert.equal(corsOrigin('http://localhost:5173', allowed), 'http://localhost:5173');
  assert.equal(corsOrigin('https://evil.com', allowed), 'https://sales.plinkmind.world');
});

test('webhook key is derived, stable, and never the raw secret', async () => {
  const k1 = await webhookKey('s3cret', 'inbound');
  assert.equal(k1, await webhookKey('s3cret', 'inbound'));
  assert.notEqual(k1, await webhookKey('s3cret', 'brevo_event'));
  assert.ok(!k1.includes('s3cret'));
  assert.equal(await validWebhookKey(k1, 's3cret', 'inbound'), true);
  assert.equal(await validWebhookKey('s3cret', 's3cret', 'inbound'), true); // old webhooks keep working
  assert.equal(await validWebhookKey('wrong', 's3cret', 'inbound'), false);
  assert.equal(await validWebhookKey(k1, '', 'inbound'), false);
});

test('clientIp and cron header', () => {
  const req = new Request('https://x', { headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1', 'x-cron-secret': 'abc' } });
  assert.equal(clientIp(req), '1.2.3.4');
  assert.equal(isCronRequest(req, 'abc'), true);
  assert.equal(isCronRequest(req, ''), false);
  assert.equal(clientIp(new Request('https://x')), 'unknown');
});
