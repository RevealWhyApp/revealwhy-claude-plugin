import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withPatience, stepRealism, evidenceRealism } from './realism-result.mjs';

const dirWith = (files) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-rr-'));
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(d, k), JSON.stringify(v));
  return d;
};
const profile = { name: 'typical', label: 'a typical visitor on a phone', screensSearching: { ease: 1, limit: 3 }, wrongDoors: { ease: 1, limit: 3 }, noProgress: { ease: 2, limit: 5 }, secondsWaited: { ease: 3, limit: 10 } };
const rec = (o) => ({ schema: 'job-check-patience/1', device: 'phone', profile, now: {}, most: { screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 }, total: { screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 }, over: [], gaveUp: null, ...o });
const gone = { measure: 'screensSearching', value: 3.5, limit: 3, step: 8, reason: 'a typical visitor on a phone would have given up here: scrolled 3.5 screens looking for one thing (limit 3)' };

test('a walk without a patience record is left exactly as it was (an older driver)', () => {
  const r = { route: 'menus', verdict: 'done', walk: 'w1', cite: [3] };
  assert.deepEqual(withPatience(r, dirWith({}), []), r);
  assert.deepEqual(withPatience(r, null, []), r);
});

test('done inside the budget stays done and carries the record', () => {
  const r = withPatience({ route: 'menus', verdict: 'done', walk: 'w1' }, dirWith({ 'patience.json': rec({}) }), []);
  assert.equal(r.verdict, 'done');
  assert.equal(r.patience.profile.name, 'typical');
  assert.equal(r.patience.gaveUp, null);
  assert.equal(r.patience.now, undefined); // the result keeps what was measured, not the driver's running state
});

test('done past ease is done with a struggle, with the measured reason in why and struggle', () => {
  const over = [{ measure: 'screensSearching', value: 2.6, ease: 1, reason: 'scrolled 2.6 screens looking for one thing (easy up to 1)' }];
  const r = withPatience({ route: 'menus', verdict: 'done', walk: 'w1', why: 'Found it in the end.', struggle: ['the menu was long'] }, dirWith({ 'patience.json': rec({ over }) }), []);
  assert.equal(r.verdict, 'done with a struggle');
  assert.match(r.why, /^Done, with difficulty: scrolled 2\.6 screens looking for one thing \(easy up to 1\)\. Found it in the end\.$/);
  assert.deepEqual(r.struggle, ['the menu was long', 'Measured: scrolled 2.6 screens looking for one thing (easy up to 1)']);
});

test('a give-up is not done at the step the driver ended the walk, whatever word the visitor used', () => {
  const lines = [{ line: 7, action: 'scroll', result: 'done' }, { line: 8, action: 'scroll', result: 'refused', gaveUp: gone }];
  for (const word of ['skipped (budget)', 'could_not_tell', 'not done']) {
    const r = withPatience({ route: 'menus', verdict: word, walk: 'w1' }, dirWith({ 'patience.json': rec({ gaveUp: gone }) }), lines);
    assert.equal(r.verdict, 'not done');
    assert.match(r.why, /scrolled 3\.5 screens looking for one thing \(limit 3\)/);
    assert.deepEqual(r.lostAt, { line: 8, control: null });
    assert.deepEqual(r.cite, [8]);
  }
  // our own guard stopped this walk earlier: it stays ours
  const ours = withPatience({ route: 'menus', verdict: 'could_not_tell', walk: 'w1' }, dirWith({ 'patience.json': rec({ gaveUp: gone }) }), [{ line: 4, result: 'stopped by our guard' }, ...lines]);
  assert.equal(ours.verdict, 'could_not_tell');
});

test('a step carries its load, and its attention when the walk has one', () => {
  const load = { controls: 47, words: 310, needed: { name: 'Save', w: 70, h: 14, fontPx: 11, contrast: 1.6, rank: 31, of: 47, shown: false, fromTop: 0.95, screensDown: 3.2, firstScreen: false, fromLastAction: 2.5, scrolled: 2.1, seenOn: '004.png', box: { x: 1, y: 2, w: 70, h: 14 } } };
  const d = dirWith({ 'attention.json': { provider: 'local', model: { id: 'rw-sal-baseline', version: '0.2.0', validation: 'provisional' }, screens: [{ line: 5, screenshot: '004.png', firstLook: { x: 200, y: 90 }, needed: { noticed1s: 0.04, noticed3s: 0.11, inFirstLook: false } }] } });
  const s = stepRealism(d, { line: 5, load });
  assert.equal(s.load.needed.screensDown, 3.2);
  assert.equal(s.load.needed.box, undefined); // the box and picture name are the driver's working data
  assert.deepEqual(s.attention, { firstLook: { x: 200, y: 90 }, noticed1s: 0.04, noticed3s: 0.11, inFirstLook: false, model: 'rw-sal-baseline 0.2.0', validation: 'provisional' });
  assert.deepEqual(stepRealism(d, { line: 6 }), {});
  assert.deepEqual(stepRealism(null, { line: 5, load }).attention, undefined);
  const e = evidenceRealism({ line: 5, load });
  assert.match(e.measured, /"Save" was 3\.2 screens down the page, 70×14 px, 11 px text, contrast 1\.6:1, number 31 of 47 controls/);
  assert.deepEqual(evidenceRealism({ line: 6 }), {});
});
