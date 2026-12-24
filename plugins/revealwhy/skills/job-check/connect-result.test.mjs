// What `connect.mjs result` writes rests on the driver's record (walk.json and actions.jsonl), not on the summary's words.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildResult, FINDING_KINDS, manifestOf } from './connect.mjs';
import { pluginInfo } from './witness.mjs';
import { PEOPLE, personFor } from './visitor/people.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jc-result-'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const JOBS = [{ id: 'J1', role: 'member', goal: 'Add a task', done_when: ['Task saved'] }];

/** One walk folder as the driver leaves it: numbered log lines, one picture each, and the walk's record. */
function walk(run, name, { seen = [{ step: 3, onScreenAtStart: false }], items = ['Task saved'], viewport = { width: 1366, height: 650 }, interruption = null, ended = true, record = true, build = { mark: 'aaaa', markAtEnd: 'aaaa' }, flat = [], startedAt = '2026-12-21T10:00:00.000Z', stop = { screenChanged: true }, patience = null, person = undefined, waited = undefined } = {}) {
  const dir = path.join(run, name);
  fs.mkdirSync(dir, { recursive: true });
  const line = (n, o) => ({ line: n, result: 'done', step: n, screen: `https://app.test/tasks${n > 2 ? '/17/edit' : ''}`, title: 'Tasks', screenshot: `00${n}.png`, frameCheck: flat.includes(n) ? 'flat' : 'ok', viewport, ...o });
  const lines = [
    line(1, { action: 'start', url: 'https://app.test/' }),
    line(2, { action: 'click', name: 'New task', pathBefore: '/tasks', pathAfter: '/tasks/new', screenChanged: true }),
    line(3, { action: 'click', name: 'Save', pathBefore: '/tasks/17/edit', pathAfter: '/tasks/17/edit', screenChanged: false, ...stop, ...(waited ? { waited } : {}) }),
    { line: 4, action: 'stop', result: 'walk ended' },
  ];
  fs.writeFileSync(path.join(dir, 'actions.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  for (const n of [1, 2, 3]) fs.writeFileSync(path.join(dir, `00${n}.png`), Buffer.concat([PNG, Buffer.from(`${name}${n}`)]));
  if (patience) fs.writeFileSync(path.join(dir, 'patience.json'), JSON.stringify(patience));
  if (record) fs.writeFileSync(path.join(dir, 'walk.json'), JSON.stringify({ schema: 'job-check-walk/1', plugin: pluginInfo(), startedAt, ended, viewport, build, doneWhen: items ? { items, seen } : null, interruption, ...(person ? { person } : {}) }));
  return name;
}
const route = (walkName, verdict, extra = {}) => ({ route: 'menus', walk: walkName, verdict, why: 'as reported', cite: [3], ...extra });
const summary = (routes, findings = []) => ({ product: 'App', site: 'https://app.test', jobs: [{ id: 'J1', role: 'member', goal: 'Add a task', routes }], findings });
const build = (run, routes, opts = {}, findings = []) => buildResult(run, summary(routes, findings), { listJobs: JOBS, ...opts });

test('a done the record supports is saved as done, with the driver\'s own facts beside it', () => {
  const run = tmp();
  const r = build(run, [route(walk(run, 'a'), 'done')]);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.secondWalk, []);
  const job = r.result.jobs[0];
  const one = job.runs[0];
  assert.equal(one.verdict, 'done');
  assert.deepEqual(one.doneWhenSeen, [{ step: 3, onScreenAtStart: false }]);
  assert.deepEqual(one.viewport, { width: 1366, height: 650 });
  assert.equal(one.device, 'computer');
  assert.equal(one.interruption, undefined);
  assert.equal(one.steps.find((s) => s.n === 3).frameCheck, 'ok');
  assert.deepEqual(job.doneWhenMet, [true]);
  assert.deepEqual(r.result.plugin, pluginInfo());
  assert.deepEqual(r.result.build, { mark: 'aaaa', markAtEnd: 'aaaa' });
});

test('a done whose words never appeared is never saved as done, whatever the summary says: the visitor stopped by itself, so it is not done (lane 6)', () => {
  const run = tmp();
  const r = build(run, [route(walk(run, 'a', { seen: [null] }), 'done', { why: 'The task was clearly saved.' })]);
  const one = r.result.jobs[0].runs[0];
  assert.equal(one.verdict, 'not_done');
  assert.match(one.why, /never appeared/);
  assert.deepEqual(one.doneWhenSeen, [null]);
  assert.equal(r.result.jobs[0].verdict, 'not_done');
  assert.deepEqual(r.result.jobs[0].doneWhenMet, [false]);
  assert.equal(r.adjusted.length, 1);
  assert.deepEqual({ job: r.adjusted[0].job, from: r.adjusted[0].from, to: r.adjusted[0].to }, { job: 'J1', from: 'done', to: 'not_done' });
});

test('done is refused when the words were there from the start, when there is no record, and when the picture is flat', () => {
  for (const [opts, why] of [
    [{ seen: [{ step: 1, onScreenAtStart: true }] }, /already on the screen at the start/],
    [{ record: false }, /no record/],
    [{ items: null }, /no record/],
    [{ flat: [3] }, /no picture/],
    [{ build: { mark: 'aaaa', markAtEnd: 'bbbb' }, interruption: 'build_changed' }, /updated during the walk/],
  ]) {
    const run = tmp();
    const one = build(run, [route(walk(run, 'a', opts), 'done with a struggle')]).result.jobs[0].runs[0];
    assert.equal(one.verdict, 'could_not_tell', JSON.stringify(opts));
    assert.match(one.why, why);
  }
});

const BLOCK = { id: 'F1', jobId: 'J1', route: 'menus', kind: 'no_effect', severity: 'blocks the job', place: 'Edit task', words: 'Pressing Save did nothing', evidence: [{ walk: 'a', line: 3 }] };
const JUDGED = 'not done on the visitor\u2019s own account: the driver recorded no cause for the give-up';

test('a give-up with a cause the driver recorded stands on one walk, whatever words the summary uses', () => {
  for (const opts of [
    { stop: { screenChanged: false } },
    { stop: { result: 'covered', coveredBy: { kind: 'consent', words: 'We use cookies' } } },
    { stop: { serverSaid: ['POST /api/tasks: the server said 500'] } },
    // a give-up on a screen where a banner covered a control: the cover is the recorded cause
    { patience: { gaveUp: { measure: 'screensSearching', value: 3.5, limit: 3, step: 3, covered: [{ control: 'Save', by: { kind: 'consent', words: 'We use cookies' } }] } } },
  ]) {
    const run = tmp();
    const r = build(run, [route(walk(run, 'a', { seen: [null], ...opts }), 'not done')]);
    assert.deepEqual(r.secondWalk, [], JSON.stringify(opts));
    assert.equal(r.result.jobs[0].runs[0].verdict, 'not_done');
    // the stop step is on record even when the summary left it out
    assert.equal(r.result.jobs[0].runs[0].lostAt.step, 3);
  }
});

test('a give-up on the visitor\'s own account waits for a second witness, whatever words the summary uses', () => {
  const run = tmp();
  walk(run, 'a', { seen: [null] });
  assert.deepEqual(build(run, [route('a', 'not done')]).secondWalk, [{ job: 'J1', route: 'menus', device: 'computer', why: JUDGED, person: { JC_PERSON: personFor('J1').id, line: personFor('J1').line } }]);
  // a give-up on patience alone (did not find, did not wait, lost patience) is the visitor's behaviour too
  const run2 = tmp();
  walk(run2, 'a', { seen: [null], patience: { gaveUp: { measure: 'screensSearching', value: 3.5, limit: 3, step: 3 } } });
  assert.equal(build(run2, [route('a', 'not done')]).secondWalk.length, 1);
  // the coordinator's choice of severity and strength does not decide it
  for (const strength of ['measured', 'accessibility_tree', 'before_after', 'visual'])
    assert.equal(build(run, [route('a', 'not done')], {}, [{ ...BLOCK, strength }]).secondWalk.length, 1, strength);
});

test('every walk is saved as it went: two that agree, and two that came out differently', () => {
  const run = tmp();
  const two = build(run, [route(walk(run, 'a', { seen: [null] }), 'not done'), route(walk(run, 'b', { seen: [null] }), 'not done')]);
  assert.deepEqual(two.secondWalk, []);
  assert.deepEqual(two.result.jobs[0].runs.map((x) => [x.run, x.verdict]), [[1, 'not_done'], [2, 'not_done']]);
  assert.equal(two.result.runsPerRoute, 2);
  const run2 = tmp();
  const split = build(run2, [route(walk(run2, 'a', { seen: [null] }), 'not done'), route(walk(run2, 'b'), 'done')]);
  assert.deepEqual(split.secondWalk, []);
  assert.deepEqual(split.result.jobs[0].runs.map((x) => x.verdict), ['not_done', 'done']);
  // the way each visitor took is in its own steps, in order
  assert.deepEqual(split.result.jobs[0].runs[1].steps.map((st) => [st.verb, st.control, st.page]), [['click', 'New task', 'https://app.test/tasks'], ['click', 'Save', 'https://app.test/tasks/17/edit']]);
});

test('a walk our side ended is not the product\'s not done: it carries the driver\'s code, and asks for no second walk', () => {
  for (const code of ['site_unreachable', 'sign_in_failed', 'session_expired', 'our_guard', 'budget', 'build_changed']) {
    const run = tmp();
    const r = build(run, [route(walk(run, 'a', { seen: [null], interruption: code }), 'not done')]);
    const one = r.result.jobs[0].runs[0];
    assert.equal(one.verdict, 'could_not_tell', code);
    assert.equal(one.interruption, code);
    assert.equal(one.ours, true);
    assert.deepEqual(r.secondWalk, []);
  }
  // a walk that was never stopped through the driver has no recorded end
  const run = tmp();
  const open = build(run, [route(walk(run, 'a', { seen: [null], ended: false }), 'not done')]).result.jobs[0].runs[0];
  assert.equal(open.verdict, 'could_not_tell');
  assert.match(open.why, /not stopped through the driver/);
});

test('a done the record holds stands on one walk, also where the last check was blocked', () => {
  const run = tmp();
  const r = build(run, [route(walk(run, 'a'), 'done')]);
  assert.deepEqual(r.secondWalk, []);
  assert.equal(r.result.jobs[0].runs[0].verdict, 'done');
});

test('the measured screen names the device, and a summary that names another is an error', () => {
  const run = tmp();
  const phone = { width: 390, height: 664 };
  const ok = build(run, [route(walk(run, 'a', { viewport: phone }), 'done')]);
  assert.equal(ok.result.jobs[0].runs[0].device, 'phone');
  const bad = build(run, [route('a', 'done', { device: 'computer' })]);
  assert.match(bad.problems.join('\n'), /J1 menus: the summary says computer, but the walk measured a 390x664 screen \(phone\)/);
});

test('a finding is anchored to the log line of its first evidence step, and "confirmed" needs two walks', () => {
  const run = tmp();
  const finding = { id: 'F1', jobId: 'J1', route: 'menus', kind: 'no_effect', severity: 'blocks the job', strength: 'before_after', place: 'Edit task', words: 'Pressing Save did nothing', certainty: 'confirmed' };
  walk(run, 'a', { seen: [null] });
  walk(run, 'b', { seen: [null] });
  const routes = [route('a', 'not done'), route('b', 'not done')];
  const once = build(run, routes, {}, [{ ...finding, evidence: [{ walk: 'a', line: 3 }] }]).result.findings[0];
  assert.deepEqual(once.anchor, { kind: 'no_effect', path: '/tasks/:id/edit', control: 'Save' });
  assert.equal(once.certainty, 'seen once');
  const twice = build(run, routes, {}, [{ ...finding, evidence: [{ walk: 'a', line: 3 }, { walk: 'b', line: 3 }] }]);
  assert.equal(twice.result.findings[0].certainty, 'confirmed');
  assert.equal(twice.result.findings[0].runsSeen, 2);
  assert.deepEqual(twice.register.findings[0].anchor, { kind: 'no_effect', path: '/tasks/:id/edit', control: 'Save' });
});

test('a server of today takes a result with the new fields (the stub of the plugin\'s own tests)', async (t) => {
  const stubFile = path.join(HERE, '..', '..', '..', 'job-check', 'test', 'stub-revealwhy.mjs');
  if (!fs.existsSync(stubFile)) return t.skip('the stub server is not in this copy of the plugin');
  const { startStub } = await import(pathToFileURL(stubFile).href);
  const run = tmp();
  const finding = { id: 'F1', jobId: 'J1', route: 'menus', kind: 'no_effect', severity: 'blocks the job', strength: 'before_after', place: 'Edit task', words: 'Pressing Save did nothing', evidence: [{ walk: 'a', line: 3 }] };
  const r = build(run, [route(walk(run, 'a', { seen: [null] }), 'not done'), route(walk(run, 'b', { seen: [null], flat: [2] }), 'not done')], {}, [finding]);
  assert.deepEqual(r.problems, []);
  fs.writeFileSync(path.join(run, 'job-check-result.json'), JSON.stringify(r.result));
  fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify(r.register));
  fs.writeFileSync(path.join(run, 'inventory.json'), JSON.stringify({ jobs: JOBS }));
  const m = manifestOf(run);
  assert.equal(m.error, undefined);
  const sent = m.manifest.result;
  assert.ok(sent.plugin.version && sent.build.mark && sent.findings[0].anchor.control === 'Save');
  assert.equal(sent.jobs[0].runs[1].steps.find((s) => s.n === 2).frameCheck, 'flat');
  const stub = await startStub();
  try {
    stub.state.keys.set('k', { productId: 'p_acme', scopes: ['write:job_import'] });
    const res = await fetch(`${stub.host}/api/projects/p_acme/job-import`, { method: 'POST', headers: { authorization: 'Bearer k', 'content-type': 'application/json' }, body: JSON.stringify(m.manifest) });
    assert.equal(res.status, 201);
    const kept = [...stub.state.imports.values()][0].manifest.result;
    assert.deepEqual(kept.jobs[0].runs[0].doneWhenSeen, [null]);
  } finally {
    await stub.close();
  }
});

test('the person each visitor was is on its run, and a second visitor is asked for as someone else', () => {
  const run = tmp();
  const [one, two] = [PEOPLE[1], PEOPLE[3]];
  const r = build(run, [route(walk(run, 'a', { seen: [null], person: one }), 'not done')]);
  assert.notEqual(r.secondWalk[0].person.JC_PERSON, one.id);
  assert.ok(PEOPLE.some((p) => p.id === r.secondWalk[0].person.JC_PERSON && p.line === r.secondWalk[0].person.line));
  const both = build(run, [route('a', 'not done'), route(walk(run, 'b', { person: two }), 'done')]);
  assert.deepEqual(both.result.jobs[0].runs.map((x) => x.person), [one, two]);
  assert.equal(build(run, [route(walk(run, 'c'), 'done')]).result.jobs[0].runs[0].person, undefined);
});

test('one rule for a give-up on patience: witness.mjs decides, and the words of the skill only point to it', () => {
  const skill = fs.readFileSync(path.join(HERE, 'SKILL.md'), 'utf8');
  const rule = skill.split('\n').find((l) => l.startsWith('- **A recorded fact stands on one walk'));
  assert.match(rule, /witness\.mjs/);
  assert.doesNotMatch(rule, /patience budget ran out|400 or more|timed out/, 'the causes are listed in one place');
  assert.match(rule, /patience[^.]*(judgment|second)/i);
});

const REMARK = { id: 'F1', jobId: 'J1', route: 'menus', kind: 'unclear_words', severity: 'minor', strength: 'visual', place: 'New task', words: 'The button that saves the task says only "Submit" (003.png).' };
test('a remark tied to a control on a screen is kept as minor: the journey reads exactly as it did without it', () => {
  const run = tmp();
  walk(run, 'a');
  const plain = build(run, [route('a', 'done')]);
  const r = build(run, [route('a', 'done')], {}, [{ ...REMARK, evidence: [{ walk: 'a', line: 3 }] }]);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.result.jobs, plain.result.jobs);
  assert.equal(r.result.findings[0].minor, true);
  // the wire's severity is the mildest one the server knows; "minor" goes beside it
  assert.deepEqual([r.register.findings[0].severity, r.register.findings[0].minor], ['extra_steps', true]);
  assert.equal(r.result.findings[0].evidence[0].shot, 'a/003.png');
  // no picture of the screen, or no words of it: advice, not a remark
  assert.match(build(run, [route('a', 'done')], {}, [{ ...REMARK, evidence: [{ walk: 'a', line: 4 }] }]).problems.join(), /F1: a minor finding needs the picture/);
  assert.match(build(run, [route('a', 'done')], {}, [{ ...REMARK, words: 'Buttons should be clearer.', evidence: [{ walk: 'a', line: 3 }] }]).problems.join(), /F1: a minor finding quotes/);
  // and it never lifts a not done to a fact
  const lone = tmp();
  walk(lone, 'a', { seen: [null] });
  assert.equal(build(lone, [route('a', 'not done')], {}, [{ ...REMARK, evidence: [{ walk: 'a', line: 3 }] }]).secondWalk.length, 1);
  assert.equal(build(run, [route('a', 'done')], { kinds: 'v1' }, [{ ...REMARK, evidence: [{ walk: 'a', line: 3 }] }]).result.findings[0].kind, 'misread_word');
});

test('a slow screen is a finding of its own, only with a time the driver recorded', () => {
  const run = tmp();
  walk(run, 'slow', { waited: { seconds: 2.7, beyond: 0.7 } });
  walk(run, 'quick', { waited: { seconds: 0.6, beyond: 0 } });
  walk(run, 'none');
  const slow = { ...REMARK, kind: 'slow_response', severity: 'extra steps', strength: 'measured', words: 'Saving gives no sign of work (003.png).' };
  const r = build(run, [route('slow', 'done')], {}, [{ ...slow, evidence: [{ walk: 'slow', line: 3 }] }]);
  assert.deepEqual(r.problems, []);
  assert.equal(r.result.findings[0].kind, 'slow_response');
  assert.match(r.result.findings[0].evidence[0].measured, /waited 2\.7 s after "Save", 0\.7 s longer/);
  for (const w of ['quick', 'none']) assert.match(build(run, [route(w, 'done')], {}, [{ ...slow, evidence: [{ walk: w, line: 3 }] }]).problems.join(), /F1: .*recorded time/, w);
  assert.match(build(run, [route('slow', 'done')], {}, [{ ...slow, strength: 'visual', evidence: [{ walk: 'slow', line: 3 }] }]).problems.join(), /F1: .*measured/);
});

test('the verifier keeps a remark about something on the screen; GENERIC is for advice tied to nothing', () => {
  const report = fs.readFileSync(path.join(HERE, 'tasks', 'report.md'), 'utf8');
  assert.match(report, /\*\*MINOR\*\*/);
  assert.match(report, /\*\*GENERIC\*\*: advice (that is )?not tied to anything on (a|the) screen/);
  assert.match(report, /slow_response/);
});

test('whatever the coordinator writes, a walk the visitor ended without the success ever shown is not done', () => {
  const words = ['could_not_tell', 'done', 'done with a struggle', 'not done'];
  const verdicts = words.map((w) => { const run = tmp(); return build(run, [route(walk(run, 'a', { seen: [null] }), w)]).result.jobs[0].runs[0].verdict; });
  assert.deepEqual(verdicts, words.map(() => 'not_done'));
  const run = tmp();
  const r = build(run, [route(walk(run, 'a', { seen: [null] }), 'could_not_tell', { why: 'I could not judge the chart.' })]);
  assert.deepEqual(r.adjusted.map((x) => [x.from, x.to]), [['could_not_tell', 'not_done']]);
  assert.match(r.result.jobs[0].runs[0].why, /never appeared|never shown/);
  assert.equal(r.result.jobs[0].runs[0].ours, undefined);
  // an end of ours, a walk still open, words that were there from the start, a stop at the send step: still ours to doubt
  for (const o of [{ interruption: 'our_guard' }, { ended: false }, { seen: [{ step: 1, onScreenAtStart: true }] }, { record: false }]) {
    const x = tmp();
    assert.equal(build(x, [route(walk(x, 'a', { seen: [null], ...o }), 'could_not_tell')]).result.jobs[0].runs[0].verdict, 'could_not_tell', JSON.stringify(o));
  }
  const y = tmp();
  assert.equal(build(y, [route(walk(y, 'a', { seen: [null] }), 'reached the send step')]).result.jobs[0].runs[0].verdict, 'could_not_tell');
});

test('the task text names every finding kind and severity a summary may use', () => {
  const run = fs.readFileSync(path.join(HERE, 'tasks', 'run.md'), 'utf8');
  const line = run.split('\n').find((l) => l.startsWith('- **Finding kinds'));
  assert.ok(line, 'one line lists them');
  assert.deepEqual([...line.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).filter((k) => FINDING_KINDS.includes(k)).sort(), [...FINDING_KINDS].sort());
  for (const s of ['blocks the job', 'hidden way', 'misread', 'extra steps', 'minor', 'measured', 'accessibility_tree', 'before_after', 'visual']) assert.ok(line.includes(s), s);
});
