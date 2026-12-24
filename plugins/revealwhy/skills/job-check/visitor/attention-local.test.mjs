import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { localAttention, loopbackUrl } from './attention-local.mjs';
import { attentionState, attentionFor } from '../attention.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const cands = [
  { name: 'Share', rank: 1, x: 10, y: 10, w: 300, h: 48 },
  { name: 'Publish report', rank: 2, x: 20, y: 600, w: 70, h: 14, chosen: true },
];
function walkDir() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-attn-'));
  const lines = [
    { line: 0, action: 'start', screenshot: '001.png', viewport: { width: 390, height: 664 } },
    { line: 1, action: 'scroll', screenshot: '002.png', viewport: { width: 390, height: 664 } },
    { line: 2, action: 'click', name: 'Publish report', screenshot: '003.png', viewport: { width: 390, height: 664 }, seenOn: '002.png', candidates: cands },
    { line: 3, action: 'click', name: 'Gone', viewport: { width: 390, height: 664 }, seenOn: '009.png', candidates: cands },
  ];
  fs.writeFileSync(path.join(d, 'actions.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n'));
  for (const n of ['001', '002', '003']) fs.writeFileSync(path.join(d, `${n}.png`), PNG);
  return d;
}
async function service(handler) {
  const got = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      got.push({ url: req.url, body: b ? JSON.parse(b) : null });
      const [status, body] = handler(req, b ? JSON.parse(b) : null);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, got, close: () => new Promise((r) => srv.close(r)) };
}
const answer = (body) => ({
  model: { id: 'rw-sal-baseline', version: '0.2.0', validation: { desktop: 'provisional', phone: 'provisional' } },
  deviceClass: 'phone',
  elements: body.elements.map((e, i) => ({ id: e.id, pNotice: { 1000: i === 0 ? 0.88 : 0.04, 3000: i === 0 ? 1 : 0.11 } })),
  peaks: [{ x: 160, y: 34, mass: 0.2 }, { x: 40, y: 600, mass: 0.01 }],
});

test('only a service on this machine is used: the pictures never leave it', () => {
  assert.equal(loopbackUrl('http://127.0.0.1:8090'), 'http://127.0.0.1:8090');
  assert.equal(loopbackUrl('http://localhost:8090/'), 'http://localhost:8090');
  assert.equal(loopbackUrl('http://[::1]:8090'), 'http://[::1]:8090');
  for (const bad of ['https://attention.example.com', 'http://10.0.0.5:8090', 'http://127.0.0.1.evil.test', 'ftp://127.0.0.1', '', undefined]) assert.equal(loopbackUrl(bad), null);
  const off = attentionState({ provider: 'local', env: {} });
  assert.equal(off.on, false);
  assert.match(off.why, /JC_ATTENTION_URL/);
  assert.equal(attentionState({ provider: 'local', env: { JC_ATTENTION_URL: 'https://attention.example.com' } }).on, false);
  // no RevealWhy account, no key and no yes are needed: nothing is sent anywhere
  assert.equal(attentionState({ provider: 'local', env: { JC_ATTENTION_URL: 'http://127.0.0.1:8090' }, repo: '/nonexistent' }).on, true);
});

test('each step that chose something is scored on the picture the visitor saw, with the competing controls', async () => {
  const s = await service((req, body) => (req.url === '/v2/health' ? [200, { model_loaded: true }] : [200, answer(body)]));
  const d = walkDir();
  try {
    const out = await attentionFor(d, { provider: 'local', env: { JC_ATTENTION_URL: s.url } });
    assert.deepEqual({ on: out.on, screens: out.screens }, { on: true, screens: 1 });
    const call = s.got.find((g) => g.url === '/v2/screens:analyze');
    assert.deepEqual(call.body.viewport, { width: 390, height: 664, deviceClass: 'mobile' });
    assert.deepEqual(call.body.elements.map((e) => e.rect), [{ x: 10, y: 10, w: 300, h: 48 }, { x: 20, y: 600, w: 70, h: 14 }]);
    assert.equal(call.body.image.b64, PNG.toString('base64'));
    const file = JSON.parse(fs.readFileSync(path.join(d, 'attention.json'), 'utf8'));
    assert.deepEqual(file.model, { id: 'rw-sal-baseline', version: '0.2.0', validation: 'provisional' });
    assert.deepEqual(file.screens, [
      { line: 2, screenshot: '002.png', firstLook: { x: 160, y: 34, by: 'attention' }, needed: { noticed1s: 0.04, noticed3s: 0.11, inFirstLook: false }, share: [{ name: 'Share', noticed1s: 0.88 }, { name: 'Publish report', noticed1s: 0.04, chosen: true }] },
    ]);
    assert.equal(file.skipped, 1); // the step whose picture is not in the folder
  } finally {
    await s.close();
  }
});

test('a service that is not running, or answers badly, gives no attention and no made-up numbers', async () => {
  const d = walkDir();
  const down = await attentionFor(d, { provider: 'local', env: { JC_ATTENTION_URL: 'http://127.0.0.1:9' } });
  assert.equal(down.on, false);
  assert.match(down.why, /not answering/);
  assert.equal(fs.existsSync(path.join(d, 'attention.json')), false);
  const s = await service((req) => (req.url === '/v2/health' ? [200, { model_loaded: true }] : [503, { error: 'busy' }]));
  try {
    const out = await localAttention(d, s.url);
    assert.equal(out.screens.length, 0);
    assert.equal(out.skipped, 2);
  } finally {
    await s.close();
  }
});
