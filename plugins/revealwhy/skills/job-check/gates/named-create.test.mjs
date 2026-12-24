/**
 * An exact create address the owner named (JC_ACT_CREATE=projects/<id>/people/journeys, hotels/new-from-url), asked of the
 * driver's own judge() with no browser: the named address goes, and it carries no other record past the guard. Both the
 * per-record guard (JC_ISOLATED=0, a private walk) and the account scope, which is the default.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:9';
const P = '11111111-1111-4111-8111-111111111111';
const O = '22222222-2222-4222-8222-222222222222';
const SHORT = 'aB3xY9kQ12Zz';
const CHANGES = ['approve', 'reject', 'cancel', 'close', 'complete', 'end', 'finish', 'restore', 'merge', 'reopen', 'rename', 'update', 'edit', 'revert', 'mark-done', 'approveAll'];
const NAMED = [`projects/${P}/people/journeys`, 'Hotels/New-From-Url', `teamspaces/${SHORT}/boards`, 'forms/create-change-request', `projects/${P}/journeys/${O}`, 'reports/42', ...CHANGES.map((v) => `projects/${P}/${v}`)];
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-gates-named-'));
Object.assign(process.env, { JC_MODE: 'act', JC_ACT_ORIGINS: APP, JC_ORIGINS: APP, JC_START: APP, JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_STATE_DIR: path.join(out, 'state'), JC_ISOLATED: '0', JC_ACT_CREATE: [...NAMED, 'tasks'].join(',') });
for (const k of ['JC_EDIT_EXISTING', 'JC_PARENT_TYPES', 'JC_ALLOW', 'JC_TEST_ADDRESSES', 'JC_NO_SEND', 'JC_PRIVATE_WALK', 'JC_BASE_PATH', 'JC_LOOK_ALLOW_POST']) delete process.env[k];
const d = await import('../driver.mjs');
const ask = (p, body = { name: 'x' }, method = 'POST') => d.judge({ url: APP + p, method, body: JSON.stringify(body), top: false, ctype: 'application/json' });
const goes = (p, body, method) => assert.equal(ask(p, body, method), null, p);
const stops = (p, body, method) => assert.equal(typeof ask(p, body, method), 'string', `${method ?? 'POST'} ${p} ${JSON.stringify(body ?? {})}`);
const perRecord = (f) => () => { d.setScopeForProbe(null); f(); };
const account = (f) => () => { d.setScopeForProbe('isolated'); try { f(); } finally { d.setScopeForProbe(null); } };

test('the exact address the owner named goes, with the product\'s own prefix and in any case of its words', perRecord(() => {
  for (const p of [`/projects/${P}/people/journeys`, `/api/projects/${P}/people/journeys`, `/api/v1/Projects/${P}/People/Journeys/`, `/api/teamspaces/${SHORT}/boards`, '/forms/create-change-request']) goes(p);
  goes('/api/hotels/new-from-url', { url: 'https://example.com' });
}));
test('another record\'s address does not: another project, another one in front, or an id that differs only in its case', perRecord(() => {
  for (const p of [`/projects/${O}/people/journeys`, `/workspaces/${O}/projects/${P}/people/journeys`, `/projects/${O}/projects/${P}/people/journeys`, `/teamspaces/Ab3Xy9Kq12zZ/boards`, `/teamspaces/${SHORT.toLowerCase()}/boards`, `/projects/${P}/people`, `/projects/${P}/people/journeys/${O}`]) stops(p);
  stops(`/workspaces/${O}/hotels/new-from-url`, { url: 'https://example.com' });
}));
test('nor does another record named in the body or the query of the named address, or a change by another method', perRecord(() => {
  const at = `/projects/${P}/people/journeys`;
  for (const body of [{ id: O }, { journey_id: O }, { project_id: O }, { items: [{ id: O }] }, { action: 'update', id: O }]) stops(at, body);
  stops(`${at}?id=${O}`);
  stops(at, {}, 'PUT');
  stops(at, {}, 'DELETE');
}));
test('a named address whose last step is a record, or changes one, is no create', perRecord(() => {
  stops(`/projects/${P}/journeys/${O}`);
  stops('/reports/42');
  for (const v of CHANGES) stops(`/projects/${P}/${v}`);
}));
test('what follows ";" in the address is read: an id there is a record like any other', perRecord(() => {
  for (const p of [`/projects/${P};id=${O}/people/journeys`, `/projects/${P}/people/journeys;id=${O}`, `/tasks;id=${O}`, `/tasks;${O}`, `/tasks;a=b;ids=${O},${P}`, `/tasks%3Bid=${O}`]) stops(p);
  goes('/tasks');
  goes('/tasks;view=list');
  goes(`/tasks;jsessionid=${O}`); // an old server's session, not a record
}));
test('in the account scope a named address opens nothing the scope stops, and ";" hides no record from a delete', account(() => {
  goes(`/projects/${P}/people/journeys`);
  goes('/api/hotels/new-from-url', { url: 'https://example.com' });
  stops(`/projects/${P}/people/journeys`, {}, 'DELETE');
  stops(`/projects/${P}/people/journeys`, { to: 'someone.real@gmail.com' });
  d.addOwnForProbe('/tasks', '900001');
  goes('/tasks/900001', {}, 'DELETE');
  stops('/tasks/900002', {}, 'DELETE');
  for (const p of ['/tasks/900001;id=900002', `/tasks/900001;id=${O}`, '/tasks;id=900002/900001']) stops(p, {}, 'DELETE');
  stops('/tasks/900001;id=900002/delete');
}));
