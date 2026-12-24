/**
 * Lane 9: the guard's decisions in the owner's test environment, asked of the driver's own judge() with no browser.
 * Both sides of each narrowed rule: the harm is still stopped, and the ordinary action next to it goes through.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { harmOf } from './harm.mjs';

const APP = 'http://127.0.0.1:9';
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-gates-scope-'));
Object.assign(process.env, { JC_MODE: 'act', JC_ACT_ORIGINS: APP, JC_ORIGINS: APP, JC_START: APP, JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_STATE_DIR: path.join(out, 'state') });
for (const k of ['JC_ACT_CREATE', 'JC_EDIT_EXISTING', 'JC_PARENT_TYPES', 'JC_ISOLATED', 'JC_ALLOW', 'JC_TEST_ADDRESSES', 'JC_NO_SEND', 'JC_PRIVATE_WALK']) delete process.env[k];
const d = await import('../driver.mjs');
const F = 'application/x-www-form-urlencoded';
const J = 'application/json';
const judge = (method, p, body = '', ctype = F, top = false) => d.judge({ url: APP + p, method, body: typeof body === 'string' ? body : JSON.stringify(body), top, ctype });
const open = (p) => judge('GET', p, '', '', true);

test('in the test environment, create, edit and a send to a test inbox go with no allowlist', () => {
  d.setScopeForProbe('isolated');
  assert.equal(judge('POST', '/app/tasks', 'title=Lane+nine'), null);
  assert.equal(judge('POST', '/app/tasks/5/edit', 'title=Edited'), null, 'an edit of a record that was already there');
  assert.equal(judge('PATCH', '/api/offers/77', { title: 'x' }, J), null);
  assert.equal(judge('POST', '/onboarding/invite', 'invite=teammate%40test.revealwhy.com'), null);
});
test('the four harms stay refused there, each with its harm', () => {
  d.setScopeForProbe('isolated');
  for (const [why, harm] of [
    [judge('POST', '/app/plan/upgrade', 'csrf=x'), 'money'],
    [judge('POST', '/onboarding/invite', 'invite=someone.real%40gmail.com'), 'person'],
    [judge('DELETE', '/api/tasks/5'), 'data'],
    [judge('POST', '/app/tasks/5/delete', 'csrf=x'), 'data'],
    [judge('POST', '/app/tasks/delete', 'ids=5'), 'data'],
    [judge('POST', '/api/account/password', { new_password: 'x' }, J), 'secret'],
    [judge('POST', '/api/api-keys', { name: 'k' }, J), 'secret'],
  ]) {
    assert.ok(why, `refused (${harm})`);
    assert.equal(harmOf(why), harm, why);
  }
});
test('a page is a page: confirm pages and one-use links open in the test environment, a foreign delete page does not', () => {
  d.setScopeForProbe('isolated');
  assert.equal(open('/bookings/7/confirm'), null);
  assert.equal(open('/invitations/accept?token=abcdefgh12345678'), null);
  assert.equal(harmOf(open('/app/tasks/5/delete')), 'data');
  assert.equal(harmOf(open('/billing/upgrade')), 'money');
  // outside the account scope (JC_ISOLATED=0, or no test account): the old rules hold
  d.setScopeForProbe(null);
  assert.ok(open('/bookings/7/confirm'));
  assert.ok(open('/invitations/accept?token=abcdefgh12345678'));
});
test('word lists: a record called quote, demo or application is a record; a sales request and a key are still refused', () => {
  d.setScopeForProbe('isolated');
  assert.equal(judge('POST', '/api/quotes', { title: 'Trip to Lisbon' }, J), null);
  assert.equal(judge('POST', '/api/demos', { title: 'Sample data' }, J), null);
  assert.equal(judge('POST', '/api/applications', { hotel: 'QA Hotel 3' }, J), null);
  assert.ok(judge('POST', '/api/get-a-quote', { message: 'call me' }, J));
  assert.ok(judge('POST', '/api/request-demo', { message: 'call me' }, J));
  assert.ok(judge('POST', '/api/contact-sales', { message: 'call me' }, J));
  assert.equal(harmOf(judge('POST', '/api/oauth-apps', { name: 'x' }, J)), 'secret');
});
test('a file upload and a query key that only contains "method" go; XML and a real method override do not', () => {
  d.setScopeForProbe('isolated');
  assert.equal(judge('POST', '/api/files', 'raw-bytes', 'application/octet-stream'), null);
  assert.equal(judge('POST', '/api/tasks?sort_method=asc', { title: 'x' }, J), null);
  assert.ok(judge('POST', '/api/files', '<a/>', 'application/xml'));
  assert.ok(judge('POST', '/api/tasks/5?_method=delete', { title: 'x' }, J));
});
