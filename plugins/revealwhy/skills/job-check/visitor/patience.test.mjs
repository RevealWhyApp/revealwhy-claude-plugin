import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROFILES, READING_SHARE, patienceForRole, readsOn, profileFor, patienceMeter, settleVerdict } from './patience.mjs';

const phone = () => patienceMeter(profileFor({ device: 'phone' }));
const press = (over = {}) => ({ action: 'click', result: 'done', screenChanged: true, fp: Math.random().toString(36), path: '/a', ...over });

test('a named profile is chosen by device, and the owner can change one number', () => {
  assert.equal(profileFor({ device: 'phone' }).name, 'typical');
  assert.equal(profileFor({ device: 'phone' }).label, 'a typical visitor on a phone');
  assert.equal(profileFor({ device: 'desktop' }).label, 'a typical visitor on a computer');
  assert.deepEqual(Object.keys(PROFILES), ['impatient', 'typical', 'patient']);
  // the assistant route waits for an answer: only the waiting changes
  assert.equal(profileFor({ device: 'phone', route: 'assistant' }).secondsWaited.limit, 120);
  assert.equal(profileFor({ device: 'phone', route: 'assistant' }).screensSearching.limit, PROFILES.typical.screensSearching.limit);
  const p = profileFor({ device: 'phone', asked: '{"screensSearching":{"limit":9}}' });
  assert.equal(p.screensSearching.limit, 9);
  assert.equal(p.screensSearching.ease, PROFILES.typical.screensSearching.ease);
  assert.equal(p.changed, true);
  assert.equal(profileFor({ device: 'phone', asked: 'impatient' }).name, 'impatient');
  assert.equal(profileFor({ device: 'phone', asked: '{"profile":"patient"}' }).screensSearching.limit, PROFILES.patient.screensSearching.limit);
  // an unknown name or broken JSON never switches patience off: the device's default is used, and it says so
  assert.equal(profileFor({ device: 'phone', asked: 'no-such' }).name, 'typical');
  assert.match(profileFor({ device: 'phone', asked: '{broken' }).note, /not read/);
  // an ease above its limit is refused, not silently accepted
  assert.equal(profileFor({ device: 'phone', asked: '{"wrongDoors":{"ease":9,"limit":2}}' }).wrongDoors.ease <= 2, true);
});

test('scrolling many screens in search of one thing ends as a give-up with the number', () => {
  const m = phone();
  const limit = PROFILES.typical.screensSearching.limit;
  for (let i = 0; i < 20 && !m.gaveUp(); i++) m.note({ action: 'scroll', result: 'done', screens: 0.7 }, i + 1);
  const g = m.gaveUp();
  assert.equal(g.measure, 'screensSearching');
  assert.equal(g.kind, 'did_not_find');
  assert.ok(g.value >= limit && g.value < limit + 0.7);
  assert.equal(g.limit, limit);
  assert.match(g.reason, /scrolled \d+(\.\d)? screens/);
  assert.match(g.reason, /^a typical visitor on a phone would have given up here/);
});

test('finding the thing resets the search; a scroll that moved nothing counts as no progress', () => {
  const m = phone();
  m.note({ action: 'scroll', result: 'done', screens: 1.4 }, 1);
  m.note(press(), 2);
  assert.equal(m.record().now.screensSearching, 0);
  assert.equal(m.record().most.screensSearching, 1.4);
  m.note({ action: 'scroll', result: 'done', screens: 0 }, 3);
  assert.equal(m.record().now.noProgress, 1);
});

test('five actions in a row with no progress is a give-up, by count', () => {
  const m = phone();
  const same = { action: 'click', result: 'done', screenChanged: false, fp: 'x', path: '/a' };
  m.note(press({ fp: 'x' }), 1);
  for (let i = 0; i < 4; i++) m.note(same, i + 2);
  assert.equal(m.gaveUp(), null);
  m.note({ action: 'click', result: 'covered', fp: 'x', path: '/a' }, 6);
  assert.equal(m.gaveUp().measure, 'noProgress');
  assert.equal(m.gaveUp().value, 5);
  assert.equal(m.gaveUp().step, 6);
});

test('going round in circles is no progress: a screen seen before does not reset the count', () => {
  const m = phone();
  m.note(press({ fp: 'home', path: '/' }), 1);
  m.note(press({ fp: 'list', path: '/list' }), 2);
  for (let i = 0; i < 3; i++) {
    m.note(press({ fp: 'home', path: '/' }), 3 + i * 2);
    m.note(press({ fp: 'list', path: '/list' }), 4 + i * 2);
  }
  assert.ok(m.gaveUp());
});

test('a wrong door is a screen entered and left again with nothing done there', () => {
  const m = phone();
  m.note(press({ fp: 'home', path: '/' }), 1);
  m.note(press({ fp: 'pricing', path: '/pricing' }), 2);
  m.note({ action: 'back', result: 'done', screenChanged: true, fp: 'home', path: '/' }, 3);
  assert.equal(m.record().total.wrongDoors, 1);
  // a screen where the visitor typed something was no wrong door
  m.note(press({ fp: 'form', path: '/form' }), 4);
  m.note({ action: 'type', result: 'done', screenChanged: false, fp: 'form', path: '/form' }, 5);
  m.note(press({ fp: 'home', path: '/' }), 6);
  assert.equal(m.record().total.wrongDoors, 1);
});

test('seconds waited add up across waits and slow screens, and spend the budget', () => {
  const m = phone();
  m.note({ action: 'wait', result: 'done', screenChanged: false, fp: 'x', path: '/a', waited: 4 }, 1);
  m.note({ action: 'click', result: 'done', screenChanged: false, fp: 'x', path: '/a', ms: 5000 }, 2);
  assert.equal(m.record().now.secondsWaited, 7); // 4 s asked for, and 3 s of a 5 s screen beyond the 2 s a person expects
  assert.equal(m.gaveUp(), null);
  m.note({ action: 'wait', result: 'done', screenChanged: false, fp: 'x', path: '/a', waited: 5 }, 3);
  assert.equal(m.gaveUp().measure, 'secondsWaited');
});

test('the record names what went past ease, for "With difficulty"', () => {
  const m = phone();
  m.note({ action: 'scroll', result: 'done', screens: 2.6 }, 1);
  m.note(press(), 2);
  const r = m.record();
  assert.equal(r.gaveUp, null);
  assert.deepEqual(r.over.map((o) => o.measure), ['screensSearching']);
  assert.match(r.over[0].reason, /scrolled 2\.6 screens/);
  assert.equal(r.profile.name, 'typical');
});

test('the verdict follows the record: done past ease is a struggle, a give-up is not done and never "skipped"', () => {
  const easy = { gaveUp: null, over: [] };
  const hard = { gaveUp: null, over: [{ measure: 'screensSearching', reason: 'scrolled 2.6 screens looking for one thing (easy up to 1)' }] };
  const gone = { gaveUp: { measure: 'noProgress', reason: 'made 5 actions in a row that changed nothing (limit 5)', step: 9 }, over: [] };
  assert.deepEqual(settleVerdict('done', easy), { verdict: 'done' });
  assert.equal(settleVerdict('done', hard).verdict, 'done with a struggle');
  assert.match(settleVerdict('done', hard).why, /scrolled 2\.6 screens/);
  assert.equal(settleVerdict('skipped (budget)', gone).verdict, 'not done');
  assert.equal(settleVerdict('could_not_tell', gone).verdict, 'not done');
  assert.equal(settleVerdict('done', gone).verdict, 'done with a struggle'); // the done screen came with the action that spent it
  assert.deepEqual(settleVerdict('not done', hard), { verdict: 'not done' });
  // a walk with no record (an older driver) is left as it was
  assert.deepEqual(settleVerdict('done', null), { verdict: 'done' });
});

test('the method\'s own probes, and anything after the journey is done, do not spend a person\'s patience', () => {
  const m = phone();
  m.note(press({ fp: 'home', path: '/' }), 1);
  // a probe: a wrong value typed on purpose, a page opened again to see whether it saved
  m.note({ ...press({ fp: 'pricing', path: '/pricing' }), probe: true }, 2);
  m.note({ action: 'back', result: 'done', screenChanged: true, fp: 'home', path: '/', probe: true }, 3);
  for (let i = 0; i < 6; i++) m.note({ action: 'click', result: 'done', screenChanged: false, fp: 'home', path: '/', probe: true }, 4 + i);
  assert.deepEqual(m.record().total, { screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 });
  // the driver saw the done-when words: the journey is over, the rest is not the journey
  m.finish(10);
  for (let i = 0; i < 9; i++) m.note({ action: 'scroll', result: 'done', screens: 0.7 }, 11 + i);
  assert.equal(m.gaveUp(), null);
  assert.equal(m.record().total.screensSearching, 0);
  assert.equal(m.record().finishedAt, 10);
});

test('progress is what a person sees change: a new view counts though the page\'s words are the same', () => {
  const m = phone();
  m.note(press({ fp: 'page', path: '/', view: 'top' }), 1);
  for (let i = 0; i < 6; i++) m.note({ action: 'click', result: 'done', screenChanged: false, fp: 'page', path: '/', view: `part-${i}` }, 2 + i);
  assert.equal(m.record().most.noProgress, 0);
  // back to a view already seen is no progress
  m.note({ action: 'click', result: 'done', screenChanged: false, fp: 'page', path: '/', view: 'part-1' }, 9);
  assert.equal(m.record().now.noProgress, 1);
});

test('a search that ended by reaching the thing is not a give-up: the press goes, and the distance is the difficulty', () => {
  const m = phone();
  m.note({ action: 'key', key: 'End', result: 'done', screens: 8.4 }, 1);
  assert.equal(m.gaveUp().measure, 'screensSearching');
  m.reached();
  assert.equal(m.gaveUp(), null);
  m.note(press(), 2);
  assert.equal(m.gaveUp(), null);
  assert.equal(m.record().over[0].value, 8.4);
  // only a search can be ended by reaching: other give-ups stand
  const n = phone();
  for (let i = 0; i < 5; i++) n.note({ action: 'click', result: 'covered', fp: 'x', path: '/a' }, i + 1);
  n.reached();
  assert.equal(n.gaveUp().measure, 'noProgress');
});

test('scrolling on while reading costs a part of what looking for a control costs, and is recorded apart', () => {
  const m = phone();
  for (let i = 0; i < 4; i++) m.note({ action: 'scroll', result: 'done', screens: 1, reading: true }, i + 1);
  assert.equal(m.gaveUp(), null);
  assert.equal(m.record().total.screensSearching, 4 * READING_SHARE);
  assert.equal(m.record().screensRead, 4);
  // the same way without reading is a search
  const n = phone();
  for (let i = 0; i < 3; i++) n.note({ action: 'scroll', result: 'done', screens: 1 }, i + 1);
  assert.equal(n.gaveUp().measure, 'screensSearching');
  assert.equal(n.record().screensRead, 0);
});

test('reading on is what the visitor says it is doing, with new words in view', () => {
  for (const why of ['reading the next section', 'read on', 'continue reading the handbook', 'see the rest of the text']) assert.equal(readsOn(why, 40), true, why);
  for (const why of ['looking for the confirm button', 'reading on to find where to confirm', 'scroll down', '', undefined, 'see if there is a save button']) assert.equal(readsOn(why, 40), false, String(why));
  assert.equal(readsOn('reading the next section', 3), false, 'nothing new to read');
  assert.equal(readsOn('read on', 0), false, 'the words alone prove nothing');
});

test('a wrong door is also left through the menu: the next entry was already there before this one was opened', () => {
  const menu = ['Dashboard', 'Tasks', 'Projects', 'Settings'];
  const m = phone();
  m.start({ fp: 'signin', path: '/signin', names: ['Sign in'] });
  m.note(press({ path: '/app', control: 'Sign in', names: [...menu, 'Team handbook'] }), 1);
  m.note(press({ path: '/app/tasks', control: 'Tasks', menu: true, names: [...menu, 'New task'] }), 2);
  assert.equal(m.record().total.wrongDoors, 0, 'the first door is not yet wrong');
  m.note(press({ path: '/app/projects', control: 'Projects', menu: true, names: menu }), 3);
  assert.equal(m.record().total.wrongDoors, 1);
  m.note(press({ path: '/app/settings', control: 'Settings', menu: true, names: [...menu, 'Edit your profile'] }), 4);
  assert.equal(m.record().total.wrongDoors, 2);
  // going on inside a screen is the way, not another door
  m.note(press({ path: '/app/settings/profile', control: 'Edit your profile', names: menu }), 5);
  assert.equal(m.record().total.wrongDoors, 2);
  // back to where it started: the profile was a door too, counted once
  m.note({ action: 'back', result: 'done', screenChanged: true, fp: 'x1', path: '/app/settings' }, 6);
  assert.equal(m.record().total.wrongDoors, 3);
  // a screen where something was done is left for the next thing
  const n = phone();
  n.start({ fp: 'a', path: '/app', names: menu });
  n.note(press({ path: '/app/tasks', control: 'Tasks', menu: true, names: menu }), 1);
  n.note({ action: 'type', result: 'done', screenChanged: false, path: '/app/tasks' }, 2);
  n.note(press({ path: '/app/projects', control: 'Projects', menu: true, names: menu }), 3);
  assert.equal(n.record().total.wrongDoors, 0);
});

test('doors are counted from where the visitor really stands: after our sign-in, and when it returns by address', () => {
  const menu = ['Dashboard', 'Tasks', 'Projects', 'Settings'];
  const m = phone();
  m.start({ fp: 's', path: '/signin', names: ['Sign in'] });
  m.note({ action: 'signin', result: 'done', path: '/app' }, 1); // the driver's own: never counted, but the visitor is on /app now
  m.note(press({ from: '/app', fromNames: menu, path: '/app/tasks', control: 'Tasks', menu: true, names: menu }), 2);
  m.note(press({ from: '/app/tasks', path: '/app/projects', control: 'Projects', menu: true, names: menu }), 3);
  m.note(press({ from: '/app/projects', path: '/app/settings', control: 'Settings', menu: true, names: menu }), 4);
  m.note({ action: 'open', result: 'done', screenChanged: true, fp: 'x', from: '/app/settings', path: '/app' }, 5);
  assert.equal(m.record().total.wrongDoors, 3);
  // straight back to an earlier screen, past the one in between: one door, not two
  const n = phone();
  n.start({ fp: 'a', path: '/app', names: menu });
  n.note(press({ path: '/app/tasks' }), 1);
  n.note(press({ path: '/app/tasks/1' }), 2);
  n.note({ action: 'open', result: 'done', screenChanged: true, fp: 'y', path: '/app' }, 3);
  assert.equal(n.record().total.wrongDoors, 1);
});

test('a form that was sent and came back under another address is not a door left again', () => {
  for (const send of [press({ path: '/app/tasks', control: 'Create', button: true }), { action: 'key', key: 'Enter', result: 'done', screenChanged: true, fp: 'form2', path: '/app/tasks' }]) {
    const m = phone();
    m.start({ fp: 'a', path: '/app/tasks' });
    m.note(press({ path: '/app/tasks/new' }), 1);
    m.note(send, 2);
    assert.equal(m.record().total.wrongDoors, 0);
  }
  // a Cancel or Back button leaves it
  const n = phone();
  n.start({ fp: 'a', path: '/app/tasks' });
  n.note(press({ path: '/app/tasks/new' }), 1);
  n.note(press({ path: '/app/tasks', control: 'Cancel', button: true }), 2);
  assert.equal(n.record().total.wrongDoors, 1);
});

// ── the owner's setting: the product's (pulled with the journey list), and this repository's own file ──
const repoWith = (files) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-patience-'));
  fs.mkdirSync(path.join(repo, '.job-check'));
  for (const [name, v] of Object.entries(files)) fs.writeFileSync(path.join(repo, '.job-check', name), JSON.stringify(v));
  return repo;
};
const pulled = { schema: 'job-list/1', roles: [{ id: 'buyer', who: 'A person buying a lamp' }, { id: 'editor', who: 'Editor' }], jobs: [], visitorPatience: { default: 'impatient', roles: { buyer: 'patient' } } };

test('the product\'s visitorPatience, pulled with the journey list, sets a role\'s profile, by role id or by its words', () => {
  const repo = repoWith({ 'jobs.json': pulled });
  assert.equal(patienceForRole({ repo, role: 'buyer' }).profile.name, 'patient');
  assert.equal(patienceForRole({ repo, role: 'a person buying a lamp' }).profile.name, 'patient');
  assert.equal(patienceForRole({ repo, role: 'editor' }).profile.name, 'impatient');
  assert.equal(patienceForRole({ repo, role: 'editor' }).JC_PATIENCE, 'impatient');
});
test('roles are optional in the setting; a list without the setting, or an unknown level, is the typical profile', () => {
  assert.equal(patienceForRole({ repo: repoWith({ 'jobs.json': { ...pulled, visitorPatience: { default: 'patient' } } }), role: 'buyer' }).profile.name, 'patient');
  assert.equal(patienceForRole({ repo: repoWith({ 'jobs.json': { ...pulled, visitorPatience: undefined } }), role: 'buyer' }).profile.name, 'typical');
  assert.equal(patienceForRole({ repo: repoWith({}), role: 'buyer' }).JC_PATIENCE, '');
  assert.equal(patienceForRole({ repo: repoWith({ 'jobs.json': { ...pulled, visitorPatience: { default: 'nonsense' } } }), role: 'editor' }).profile.name, 'typical');
});
test('this repository\'s own file wins over the product where it says something, and a role over a default', () => {
  const repo = repoWith({ 'jobs.json': pulled, 'patience.json': { default: 'typical', roles: { editor: { profile: 'patient', wrongDoors: { limit: 9 } } } } });
  assert.equal(patienceForRole({ repo, role: 'editor' }).profile.wrongDoors.limit, 9);
  assert.equal(patienceForRole({ repo, role: 'buyer' }).profile.name, 'patient', 'the product\'s role over this file\'s default');
  assert.equal(patienceForRole({ repo, role: 'guest' }).profile.name, 'typical', 'this file\'s default over the product\'s');
});
