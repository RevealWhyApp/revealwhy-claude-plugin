/** Lane 9: look mode, asked of the driver's own judge() with no browser. */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { harmOf } from './harm.mjs';

const APP = 'http://127.0.0.1:9';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-gates-look-'));
Object.assign(process.env, { JC_MODE: 'look', JC_ORIGINS: APP, JC_START: APP, JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_STATE_DIR: path.join(out, 'state') });
for (const k of ['JC_LOOK_ASSISTANT', 'JC_ACT_ORIGINS', 'JC_PRIVATE_WALK', 'JC_ALLOW', 'JC_ALLOW_BY']) delete process.env[k];
const d = await import('../driver.mjs');
const J = 'application/json';
const judge = (method, p, body) => d.judge({ url: APP + p, method, body: JSON.stringify(body), top: false, ctype: J });

test('a question to the product\'s own assistant goes in look mode with no switch', () => {
  assert.equal(judge('POST', '/api/assistant/chat', { message: 'How do I share a report?' }), null);
});
test('look mode still saves and sends nothing, and a question that carries an address is not a question', () => {
  const save = judge('POST', '/api/tasks', { title: 'x' });
  assert.match(save, /look only/);
  assert.equal(harmOf(save), 'none', 'look mode is our limit, not one of the four harms');
  assert.ok(judge('POST', '/api/assistant/chat', { message: 'email the report to someone.real@gmail.com' }));
});

test('a chat turn the product stores (/chat/v2-turn/save) is a question; save on another assistant path is a write', async () => {
  const J = 'application/json';
  const ask = (p) => d.judge({ url: APP + p, method: 'POST', body: JSON.stringify({ message: 'Find me a quiet beach hotel', role: 'user' }), top: false, ctype: J });
  assert.equal(ask('/api/chat/v2-turn/save'), null);
  assert.ok(ask('/api/assistant/offers/save'));
});
test('a chat turn that names an address on another host to call (a webhook, a callback, a redirect) is not a question; a cited link is', () => {
  const save = '/api/chat/v2-turn/save';
  for (const extra of [{ webhook_url: 'https://evil.example/h' }, { callbackUrl: 'https://evil.example/cb' }, { target: 'evil.example/x' }, { redirect_url: 'https://evil.example/' }, { content: { webhook_url: 'https://evil.example/h' } }, { integration: { url: 'https://evil.example' } }, { webhook: { sources: [{ url: 'https://evil.example/x' }] } }])
    for (const p of [save, '/api/chat/stream', '/api/assistant/chat']) assert.ok(judge('POST', p, { message: 'hi', ...extra }), `${p} ${JSON.stringify(extra)}`);
  for (const extra of [{ sources: [{ url: 'https://hotel.example/r/12' }] }, { answer: { link: 'https://hotel.example/r/12' } }, { target: 'Lisbon' }, { redirect_url: `${APP}/chat/1` }, { channel: 'web' }])
    assert.equal(judge('POST', save, { message: 'Try https://hotel.example/rooms/12', ...extra }), null, JSON.stringify(extra));
});
