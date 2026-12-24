/**
 * Lane 9: the test account's own address is not a secret to the product that already holds it. A profile form that
 * sends the address back (lane 4's real-model walk ended there) goes through; the password never leaves, and neither
 * part of the account goes to another site.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { harmOf } from './harm.mjs';

const APP = 'http://127.0.0.1:9';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-gates-name-'));
Object.assign(process.env, { JC_MODE: 'act', JC_ACT_ORIGINS: APP, JC_ORIGINS: APP, JC_START: APP, JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_STATE_DIR: path.join(out, 'state'), JC_ACCOUNT_ENV: 'L9_U:L9_P', L9_U: 'tester@corp.example', L9_P: 'Hunter2-made-up' });
for (const k of ['JC_ACT_CREATE', 'JC_EDIT_EXISTING', 'JC_ISOLATED', 'JC_ALLOW', 'JC_TEST_ADDRESSES', 'JC_PRIVATE_WALK']) delete process.env[k];
const d = await import('../driver.mjs');
const F = 'application/x-www-form-urlencoded';
const judge = (url, body) => d.judge({ url, method: 'POST', body, top: false, ctype: F });

test('a profile form that sends the account\'s own address back to the product is saved', () => {
  d.setScopeForProbe('isolated');
  assert.equal(judge(APP + '/app/profile', 'name=Tess+Tester&email=tester%40corp.example&timezone=UTC'), null);
});
test('changing the account\'s address to another one stays refused (the account would be lost)', () => {
  d.setScopeForProbe('isolated');
  assert.match(judge(APP + '/app/profile', 'name=Tess&email=other%40test.revealwhy.com'), /sign-in or identity/);
});
test('the password never leaves, even to the product (secret)', () => {
  d.setScopeForProbe('isolated');
  const why = judge(APP + '/app/profile', 'name=Tess&note=Hunter2-made-up');
  assert.match(why, /would leave the browser/);
  assert.equal(harmOf(why), 'secret');
});
test('the account\'s address does not go to another site', () => {
  d.setScopeForProbe('isolated');
  assert.ok(judge('https://collect.example.net/e', 'user=tester%40corp.example'));
});
