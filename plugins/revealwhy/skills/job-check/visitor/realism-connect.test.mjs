// The visitor's patience, load and way reach job-check-result/2 through connect.mjs (lane 6's four hooks there).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildResult } from '../connect.mjs';
import { pluginInfo } from '../witness.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JOBS = [{ id: 'J1', role: 'member', goal: 'Publish the report', done_when: ['Report published'] }];
const viewport = { width: 390, height: 664 };
const profile = { name: 'typical', label: 'a typical visitor on a phone', screensSearching: { ease: 1, limit: 3 }, wrongDoors: { ease: 1, limit: 3 }, noProgress: { ease: 2, limit: 5 }, secondsWaited: { ease: 3, limit: 10 } };
const zero = { screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 };
const load = { controls: 47, words: 310, needed: { name: 'Publish report', w: 70, h: 14, fontPx: 11, contrast: 1.6, rank: 31, of: 47, shown: false, fromTop: 0.95, screensDown: 3.2, firstScreen: false, fromLastAction: 2.5, scrolled: 2.6, seenOn: '002.png', box: { x: 1, y: 2, w: 70, h: 14 } } };
const candidates = [{ name: 'Share', rank: 1, salience: 0.8, x: 10, y: 10, w: 300, h: 48, fontPx: 16, contrast: 8, fromFirstLook: 0 }, { name: 'Publish report', rank: 31, salience: 0.1, x: 1, y: 2, w: 70, h: 14, fontPx: 11, contrast: 1.6, fromFirstLook: 0.9, chosen: true }];

function walk(run, name, { patience, gaveUpLine = false, seen = [{ step: 3, onScreenAtStart: false }] } = {}) {
  const dir = path.join(run, name);
  fs.mkdirSync(dir, { recursive: true });
  const line = (n, o) => ({ line: n, result: 'done', step: n, screen: 'https://app.test/reports/17', title: 'Report', screenshot: `00${n}.png`, frameCheck: 'ok', viewport, ...o });
  const lines = [
    line(1, { action: 'start', url: 'https://app.test/' }),
    line(2, { action: 'scroll', direction: 'down', scrolledScreens: 0.7, load: { controls: 47, words: 310 } }),
    gaveUpLine ? { line: 3, action: 'scroll', result: 'refused', why: patience.gaveUp.reason, gaveUp: patience.gaveUp, viewport } : line(3, { action: 'click', name: 'Publish report', pathBefore: '/reports/17', pathAfter: '/reports/17', screenChanged: true, load, candidates, firstLook: { x: 160, y: 34, by: 'prominence' } }),
    { line: 4, action: 'stop', result: 'walk ended' },
  ];
  fs.writeFileSync(path.join(dir, 'actions.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  for (const n of [1, 2, 3]) fs.writeFileSync(path.join(dir, `00${n}.png`), Buffer.concat([PNG, Buffer.from(`${name}${n}`)]));
  fs.writeFileSync(path.join(dir, 'walk.json'), JSON.stringify({ schema: 'job-check-walk/1', plugin: pluginInfo(), startedAt: '2026-12-21T10:00:00.000Z', ended: true, viewport, build: { mark: 'aaaa', markAtEnd: 'aaaa' }, doneWhen: { items: ['Report published'], seen }, interruption: null }));
  if (patience) fs.writeFileSync(path.join(dir, 'patience.json'), JSON.stringify({ schema: 'job-check-patience/1', device: 'phone', profile, now: zero, most: zero, total: zero, over: [], gaveUp: null, ...patience }));
  return name;
}
const build = (run, routes, findings = []) => buildResult(run, { product: 'App', site: 'https://app.test', jobs: [{ id: 'J1', role: 'member', goal: 'Publish the report', routes }], findings }, { listJobs: JOBS });
const rewrite = (w, o) => { const f = path.join(w, 'walk.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...o })); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jc-realism-result-'));

test('done past ease is saved as done with a struggle, with the measured reason, the load, the candidates and the way', () => {
  const run = tmp();
  const over = [{ measure: 'screensSearching', value: 2.6, ease: 1, reason: 'scrolled 2.6 screens looking for one thing (easy up to 1)' }];
  const r = build(run, [{ route: 'menus', walk: walk(run, 'a', { patience: { most: { ...zero, screensSearching: 2.6 }, over } }), verdict: 'done', why: 'Published.', cite: [3] }], [
    { id: 'F1', jobId: 'J1', route: 'menus', kind: 'hidden_way', severity: 'hidden way', strength: 'measured', place: 'Report', words: 'Publish is far down', evidence: [{ walk: 'a', line: 3 }] },
  ]);
  const one = r.result.jobs[0].runs[0];
  assert.equal(one.verdict, 'done_with_struggle');
  assert.match(one.why, /Done, with difficulty: scrolled 2\.6 screens/);
  assert.ok(one.struggle.includes('Measured: scrolled 2.6 screens looking for one thing (easy up to 1)'));
  assert.equal(one.patience.profile.name, 'typical');
  assert.equal(one.patience.gaveUp, null);
  assert.deepEqual(one.way, [{ step: 3, path: '/reports/:id', verb: 'click', control: 'Publish report' }]);
  const st = one.steps.find((s) => s.n === 3);
  assert.equal(st.load.needed.screensDown, 3.2);
  assert.equal(st.load.needed.box, undefined);
  assert.equal(st.candidates.find((c) => c.chosen).name, 'Publish report');
  assert.deepEqual(st.firstLook, { x: 160, y: 34, by: 'prominence' });
  assert.deepEqual(one.steps.find((s) => s.n === 2).load, { controls: 47, words: 310 });
  const ev = r.result.findings[0].evidence[0];
  assert.match(ev.measured, /"Publish report" was 3\.2 screens down the page/);
  assert.equal(ev.load.controls, 47);
});

test('a give-up the visitor called "skipped (budget)" is a not-done run at the step where the driver ended the walk', () => {
  const run = tmp();
  const gaveUp = { measure: 'screensSearching', kind: 'did_not_find', value: 3.5, limit: 3, step: 2, reason: 'a typical visitor on a phone would have given up here: scrolled 3.5 screens looking for one thing (limit 3)' };
  const r = build(run, [{ route: 'menus', walk: walk(run, 'a', { patience: { gaveUp }, gaveUpLine: true, seen: [null] }), verdict: 'skipped (budget)', cite: [] }]);
  assert.deepEqual(r.problems, []);
  const job = r.result.jobs[0];
  assert.equal(job.routesNotRun.length, 0);
  const one = job.runs[0];
  assert.equal(one.verdict, 'not_done');
  assert.equal(one.interruption, undefined);
  assert.equal(one.ours, undefined);
  assert.match(one.why, /would have given up here: scrolled 3\.5 screens/);
  assert.equal(one.patience.gaveUp.kind, 'did_not_find');
  assert.equal(one.lostAt.step, 3);
  // a give-up with no recorded product cause is one person's behaviour: witness.mjs asks for a second visitor
  assert.equal(r.secondWalk.length, 1);
  assert.match(r.secondWalk[0].why, /gave up/);
  // and when a banner covered a control on that screen, the reason names it
  const run2 = tmp();
  const covered = [{ control: 'Save', by: { kind: 'consent', words: 'We use cookies to remember your settings' } }];
  const two = build(run2, [{ route: 'menus', walk: walk(run2, 'a', { patience: { gaveUp: { ...gaveUp, covered } }, gaveUpLine: true, seen: [null] }), verdict: 'not done', cite: [2] }], [
    { id: 'F1', jobId: 'J1', route: 'menus', kind: 'hidden_way', severity: 'blocks the job', strength: 'measured', place: 'Report', words: 'No way to publish', evidence: [{ walk: 'a', line: 2 }] },
  ]);
  assert.match(two.result.jobs[0].runs[0].why, /"Save" was on that screen, covered by a cookie banner \("We use cookies to remember your settings"\)\./);
  assert.deepEqual(two.result.jobs[0].runs[0].patience.gaveUp.covered, covered);
  assert.deepEqual(two.secondWalk, []); // a covered control is a recorded product cause: one walk is enough
});

test('a walk from a driver without the record is built exactly as before', () => {
  const run = tmp();
  const one = build(run, [{ route: 'menus', walk: walk(run, 'a'), verdict: 'done', why: 'Published.', cite: [3] }]).result.jobs[0].runs[0];
  assert.equal(one.verdict, 'done');
  assert.equal(one.patience, undefined);
  assert.equal(one.way, undefined);
});

test('a done the visitor believed in, after its own stop, whose success was never shown, is not done (the product let it think so)', () => {
  const run = tmp();
  const r = build(run, [{ route: 'menus', walk: walk(run, 'a', { seen: [null] }), verdict: 'done with a struggle', why: 'I worked the answer out from two screens.', cite: [3] }]);
  const one = r.result.jobs[0].runs[0];
  assert.equal(one.verdict, 'not_done');
  assert.equal(one.ours, undefined);
  assert.equal(one.interruption, undefined);
  assert.match(one.why, /^The visitor believed it was done; the success was never shown\. The done-when words never appeared on the screen: "Report published"\./);
  assert.deepEqual(one.believedDone, { step: 3, claimed: 'done with a struggle' });
  assert.equal(one.lostAt.step, 3);
  assert.deepEqual({ from: r.adjusted[0].from, to: r.adjusted[0].to }, { from: 'done with a struggle', to: 'not_done' });
  assert.deepEqual(r.secondWalk, []); // the driver's record is the fact: one observation is enough
});

test('an unsupported done stays could not tell when the walk was ours to doubt: no record, interrupted, or not stopped through the driver', () => {
  for (const change of [(w) => fs.rmSync(path.join(w, 'walk.json')), (w) => rewrite(w, { interruption: 'budget' }), (w) => rewrite(w, { ended: false }), (w) => rewrite(w, { doneWhen: { items: ['Report published'], seen: [{ step: 1, onScreenAtStart: true }] } })]) {
    const run = tmp();
    const name = walk(run, 'a', { seen: [null] });
    change(path.join(run, name));
    const one = build(run, [{ route: 'menus', walk: name, verdict: 'done', why: 'x', cite: [3] }]).result.jobs[0].runs[0];
    assert.equal(one.verdict, 'could_not_tell');
    assert.equal(one.believedDone, undefined);
  }
});
