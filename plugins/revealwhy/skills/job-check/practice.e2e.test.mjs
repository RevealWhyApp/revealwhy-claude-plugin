// End to end, on this machine only: the driver walks the practice app (started here as a plain Node server) and a
// small page served by this test, and `connect.mjs result` is given summaries that claim more than the walks recorded.
// Needs a folder where require('playwright') launches Chromium (JC_PLAYWRIGHT_DIR, the temp folder or the current one);
// without one, or without practice-app beside the plugin, every case is skipped.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DRIVER = path.join(HERE, 'driver.mjs');
const CONNECT = path.join(HERE, 'connect.mjs');
const REPLAY = path.join(HERE, 'replay.mjs');
const PRACTICE = path.join(HERE, '..', '..', '..', '..', 'practice-app');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-e2e-'));

const launches = (dir) => spawnSync(process.execPath, ['-e', "require('playwright').chromium.launch().then((b) => b.close()).then(() => process.exit(0), () => process.exit(1))"], { cwd: dir, timeout: 60000 }).status === 0;
const PW_DIR = [process.env.JC_PLAYWRIGHT_DIR, os.tmpdir(), process.cwd()].filter(Boolean).find(launches) ?? null;
const sqlite = (() => { const [a, b] = process.versions.node.split('.').map(Number); return a > 22 || (a === 22 && b >= 13); })();
const SKIP = !PW_DIR ? 'no folder here where Playwright launches Chromium' : !fs.existsSync(path.join(PRACTICE, 'server.mjs')) ? 'practice-app is not beside this copy of the plugin' : !sqlite ? 'practice-app needs Node 22.13 or newer' : false;

const children = [];
const freePort = () => new Promise((resolve) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
let nextDriverPort = 7460 + Math.floor(Math.random() * 100);

/** Start one driver; resolves with its ready line, its walk folder and do(). */
function driver(name, run, env) {
  return new Promise((resolve, reject) => {
    const out = path.join(run, name);
    nextDriverPort += 25;
    const p = spawn(process.execPath, [DRIVER], { cwd: PW_DIR, env: { ...process.env, JC_MODE: 'look', JC_MEASURE: 'off', JC_SETTLE_MS: '4000', JC_FRAME_RETRY_MS: '300', JC_PROBE_RETRY_MS: '200', JC_PROBE_MS: '4000', JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_PORT: String(nextDriverPort), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(p);
    let buf = '';
    let err = '';
    p.stderr.on('data', (c) => (err += c));
    p.stdout.on('data', (c) => {
      buf += c;
      const l = buf.split('\n').find((x) => x.startsWith('{'));
      if (!l) return;
      const ready = JSON.parse(l);
      const d = async (a) => JSON.parse(await (await fetch(`http://127.0.0.1:${ready.port}/do`, { method: 'POST', headers: { 'x-jc': ready.token }, body: JSON.stringify(a) })).text());
      resolve({ ready, out, name, d, walk: () => JSON.parse(fs.readFileSync(path.join(out, 'walk.json'), 'utf8')), log: () => fs.readFileSync(path.join(out, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) });
    });
    p.on('exit', (c) => reject(new Error(`the driver exited (${c}): ${err.slice(0, 300)}`)));
  });
}
/** `connect.mjs result` on a run folder, with its own empty home and repository. */
function result(run, jobs, summary) {
  fs.writeFileSync(path.join(run, 'summary.json'), JSON.stringify(summary));
  fs.writeFileSync(path.join(run, 'jobs.json'), JSON.stringify({ jobs }));
  const r = spawnSync(process.execPath, [CONNECT, 'result', '--run', run, '--summary', path.join(run, 'summary.json'), '--jobs', path.join(run, 'jobs.json'), '--repo', run], { env: { ...process.env, HOME: path.join(TMP, 'home') }, encoding: 'utf8' });
  const said = JSON.parse(r.stdout.trim().split('\n').pop());
  return { ...said, saved: said.ok ? JSON.parse(fs.readFileSync(path.join(run, 'job-check-result.json'), 'utf8')) : null };
}
const runDir = (name) => { const d = path.join(TMP, 'runs', name); fs.mkdirSync(d, { recursive: true }); return d; };
const job = (done_when) => [{ id: 'J1', role: 'visitor', goal: 'Get it done', done_when }];
const summary = (site, routes) => ({ product: 'Practice', site, jobs: [{ id: 'J1', role: 'visitor', goal: 'Get it done', routes }], findings: [] });

// the test's own page: a build that can change, a Save that does nothing until it is "fixed", and a blank screen
const page = { build: 'aaa111', fixed: false };
let fixture;
let FIX;
let APP;
let practice;

before(async () => {
  if (SKIP) return;
  fixture = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/blank') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html><head><title>Blank</title></head><body></body></html>');
    if (u.pathname.startsWith('/static/')) return res.writeHead(200, { 'content-type': 'text/javascript' }).end('');
    if (u.pathname === '/app') {
      return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html><head><title>Tasks</title><script src="/static/app-${page.build}.js"></script></head>
<body><h1>New task</h1><label>Title <input name="title"></label>
<button type="button" onclick="${page.fixed ? "document.getElementById('said').textContent='Task saved'" : ''}">Add task</button><p id="said"></p></body></html>`);
    }
    return res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  });
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  FIX = `http://127.0.0.1:${fixture.address().port}`;
  const port = await freePort();
  APP = `http://127.0.0.1:${port}`;
  practice = spawn(process.execPath, [path.join(PRACTICE, 'server.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  children.push(practice);
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${APP}/`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('practice-app did not start');
});
after(() => {
  for (const c of children) c.kill();
  fixture?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('practice app: a journey whose done-when words never appear cannot be saved as done, whatever the summary says', { skip: SKIP }, async () => {
  const run = runDir('never');
  const w = await driver('J1-menus', run, { JC_START: `${APP}/`, JC_DONE_WHEN: JSON.stringify(['Invitation sent to the whole team']) });
  const r = await w.d({ action: 'click', name: 'Sign in' });
  assert.equal(r.frameCheck, 'ok');
  assert.equal('doneWhen' in r || 'doneWhenSeen' in r, false, 'the record of the done-when words is never in an answer');
  const stop = await w.d({ action: 'stop' });
  assert.equal(stop.walk.interruption, null);
  assert.deepEqual(w.walk().doneWhen.seen, [null]);
  const said = result(run, job(['Invitation sent to the whole team']), summary(APP, [{ route: 'menus', walk: 'J1-menus', verdict: 'done', why: 'The invitation clearly went out to everyone.', cite: [r.log] }]));
  assert.equal(said.ok, true);
  // lane 6: the visitor stopped by itself believing it was done, and the driver recorded that the success was never
  // shown: not done on that recorded fact (no second visitor needed), never done and never could not tell
  assert.equal(said.adjusted[0].to, 'not_done');
  const one = said.saved.jobs[0].runs[0];
  assert.equal(said.saved.jobs[0].verdict, 'not_done');
  assert.equal(one.verdict, 'not_done');
  assert.deepEqual(one.believedDone, { step: r.log, claimed: 'done' });
  assert.match(one.why, /believed it was done; the success was never shown\. The done-when words never appeared on the screen: "Invitation sent to the whole team"/);
  assert.deepEqual(one.doneWhenSeen, [null]);
});

test('practice app: done-when words that appear after the start are on record, and done is saved with the build and the plugin', { skip: SKIP }, async () => {
  const run = runDir('seen');
  const words = ['Use a made-up e-mail and password'];
  const w = await driver('J1-menus', run, { JC_START: `${APP}/`, JC_DONE_WHEN: JSON.stringify(words) });
  assert.match(w.ready.build, /^[0-9a-f]{16}$/);
  const r = await w.d({ action: 'click', name: 'Sign in' });
  await w.d({ action: 'stop' });
  const said = result(run, job(words), summary(APP, [{ route: 'menus', walk: 'J1-menus', verdict: 'done', why: 'The sign-in page opened.', cite: [r.log] }]));
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.equal(said.adjusted, undefined);
  const one = said.saved.jobs[0].runs[0];
  assert.equal(one.verdict, 'done');
  assert.deepEqual(one.doneWhenSeen, [{ step: r.log, onScreenAtStart: false }]);
  assert.deepEqual(one.viewport, { width: 1366, height: 650 });
  assert.equal(one.device, 'computer');
  assert.equal(said.saved.plugin.name, 'revealwhy');
  assert.equal(said.saved.build.mark, w.ready.build);
  assert.equal(said.saved.build.markAtEnd, w.ready.build);
  assert.deepEqual(said.saved.jobs[0].doneWhenMet, [true]);
});

test('a stopped server gives site_unreachable: nothing is walked, and it cannot be saved as not done', { skip: SKIP }, async () => {
  const run = runDir('down');
  const dead = `http://127.0.0.1:${await freePort()}`;
  const w = await driver('J1-menus', run, { JC_START: `${dead}/`, JC_DONE_WHEN: JSON.stringify(['Task saved']) });
  assert.equal(w.ready.interruption, 'site_unreachable');
  const r = await w.d({ action: 'click', name: 'Sign in' });
  assert.equal(r.interruption, 'site_unreachable');
  assert.match(r.refused, /did not answer/);
  await w.d({ action: 'stop' });
  assert.equal(w.walk().interruption, 'site_unreachable');
  const said = result(run, job(['Task saved']), summary(dead, [{ route: 'menus', walk: 'J1-menus', verdict: 'not done', why: 'The page never loaded, the product is broken.', cite: [r.log] }]));
  assert.equal(said.ok, true, JSON.stringify(said));
  const one = said.saved.jobs[0].runs[0];
  assert.equal(one.verdict, 'could_not_tell');
  assert.equal(one.interruption, 'site_unreachable');
});

test('a blank page gives frameCheck: flat, after one retry, on the step and in the result', { skip: SKIP }, async () => {
  const run = runDir('blank');
  const w = await driver('J1-menus', run, { JC_START: `${FIX}/blank` });
  const r = await w.d({ action: 'look' });
  assert.equal(r.frameCheck, 'flat');
  assert.equal(r.frameRetried, true);
  await w.d({ action: 'stop' });
  const lines = w.log();
  assert.deepEqual(lines.slice(0, 2).map((l) => [l.frameCheck, l.frameRetried]), [['flat', true], ['flat', true]]);
  const said = result(run, job(['Task saved']), summary(FIX, [{ route: 'menus', walk: 'J1-menus', verdict: 'could_not_tell', why: 'Nothing on the screen.', cite: [r.log] }]));
  assert.equal(said.saved.jobs[0].runs[0].steps[0].frameCheck, 'flat');
});

test('practice app: a wrong password is sign_in_failed, never the product\'s not done', { skip: SKIP }, async () => {
  const run = runDir('signin');
  const { DEMO_ACCOUNT } = await import(pathToFileURL(path.join(PRACTICE, 'lib', 'seed.mjs')).href);
  const w = await driver('J1-menus', run, { JC_START: `${APP}/`, JC_ACCOUNT_ENV: 'E2E_USER:E2E_PASS', E2E_USER: DEMO_ACCOUNT.email, E2E_PASS: 'not-the-password-0', JC_DONE_WHEN: JSON.stringify(['Task saved']) });
  const r = await w.d({ action: 'signin' });
  assert.ok(['rejected', 'unverified'].includes(r.signInStatus), JSON.stringify(Object.keys(r)));
  const stop = await w.d({ action: 'stop' });
  assert.equal(stop.interruption, 'sign_in_failed');
  const said = result(run, job(['Task saved']), summary(APP, [{ route: 'menus', walk: 'J1-menus', verdict: 'not done', why: 'I could not get in.', cite: [r.log] }]));
  const one = said.saved.jobs[0].runs[0];
  assert.equal(one.verdict, 'could_not_tell');
  assert.equal(one.interruption, 'sign_in_failed');
});

test('a build that changes during a walk is build_changed, and its done is not saved', { skip: SKIP }, async () => {
  const run = runDir('build');
  page.build = 'aaa111';
  page.fixed = true;
  const w = await driver('J1-menus', run, { JC_START: `${FIX}/app`, JC_DONE_WHEN: JSON.stringify(['Task saved']) });
  const r = await w.d({ action: 'click', name: 'Add task' });
  page.build = 'bbb222'; // a deploy lands before the walk ends
  const stop = await w.d({ action: 'stop' });
  page.build = 'aaa111';
  page.fixed = false;
  assert.equal(stop.interruption, 'build_changed');
  assert.notEqual(stop.walk.build.mark, stop.walk.build.markAtEnd);
  assert.deepEqual(w.walk().doneWhen.seen, [{ step: r.log, onScreenAtStart: false }]);
  const one = result(run, job(['Task saved']), summary(FIX, [{ route: 'menus', walk: 'J1-menus', verdict: 'done', why: 'Saved.', cite: [r.log] }])).saved.jobs[0].runs[0];
  assert.equal(one.verdict, 'could_not_tell');
  assert.equal(one.interruption, 'build_changed');
});

test('a phone walk is saved as a phone: the record holds the same CSS viewport as the action lines', { skip: SKIP }, async () => {
  const run = runDir('phone');
  page.fixed = true;
  // (this page has no viewport meta tag: its layout width is wider than the phone's screen)
  const w = await driver('J1-menus', run, { JC_START: `${FIX}/app`, JC_DEVICE: 'phone', JC_DONE_WHEN: JSON.stringify(['Task saved']) });
  const r = await w.d({ action: 'click', name: 'Add task' });
  await w.d({ action: 'stop' });
  page.fixed = false;
  const onLines = w.log()[0].viewport;
  assert.equal(onLines.width, 390);
  assert.deepEqual(w.walk().viewport, onLines);
  assert.equal(w.walk().device, 'phone');
  const one = result(run, job(['Task saved']), summary(FIX, [{ route: 'menus', walk: 'J1-menus', verdict: 'done', why: 'Saved.', cite: [r.log] }])).saved.jobs[0].runs[0];
  assert.equal(one.device, 'phone');
  assert.deepEqual(one.viewport, onLines);
});

test('a give-up on the visitor\'s word waits for a second visitor; one the driver recorded stands; the failing path is frozen and rechecked in seconds; one blind walk confirms the fix', { skip: SKIP }, async () => {
  page.build = 'aaa111';
  page.fixed = false;
  const first = runDir('red');
  const jobs = job(['Task saved']);
  const blocked = async (run, name) => {
    const w = await driver(name, run, { JC_START: `${FIX}/app`, JC_DONE_WHEN: JSON.stringify(['Task saved']) });
    const r = await w.d({ action: 'click', name: 'Add task' });
    const gaveUp = await w.d({ action: 'look' }); // the visitor looks once more and leaves
    await w.d({ action: 'stop' });
    return { w, line: r.log, lookLine: gaveUp.log, route: { route: 'menus', walk: name, verdict: page.fixed ? 'done' : 'not done', why: page.fixed ? 'Task saved.' : 'I could not find how to add it.', cite: [page.fixed ? r.log : gaveUp.log] } };
  };
  const JUDGED = [{ job: 'J1', route: 'menus', device: 'computer', why: 'not done on the visitor\u2019s own account: the driver recorded no cause for the give-up' }];
  const slots = (list) => list.map(({ person, ...slot }) => { assert.ok(person.JC_PERSON && person.line); return slot; });
  // the walk ends on the visitor's word alone: not saved, the slot is named, whatever the summary calls its finding
  const a = await blocked(first, 'J1-menus');
  const worded = { id: 'F0', jobId: 'J1', route: 'menus', kind: 'dead_end', severity: 'blocks the job', strength: 'measured', place: 'New task', words: 'Could not find it', evidence: [{ walk: 'J1-menus', line: a.lookLine }] };
  const alone = result(first, jobs, { ...summary(FIX, [a.route]), findings: [worded] });
  assert.equal(alone.ok, false);
  assert.deepEqual(slots(alone.secondWalk), JUDGED);
  assert.equal(fs.existsSync(path.join(first, 'job-check-result.json')), false);
  // a second fresh visitor agrees: saved as not done, both walks in it, the stop step from the log
  const b = await blocked(first, 'J1-menus-2');
  const red = result(first, jobs, summary(FIX, [a.route, b.route]));
  assert.equal(red.ok, true, JSON.stringify(red));
  assert.deepEqual(red.saved.jobs[0].runs.map((x) => [x.run, x.verdict, x.lostAt.step]), [[1, 'not_done', a.lookLine], [2, 'not_done', b.lookLine]]);
  // the same single walk stands when it stops at the press the driver recorded as changing nothing
  const single = runDir('red-fact');
  fs.cpSync(a.w.out, path.join(single, 'J1-menus'), { recursive: true });
  const fact = { id: 'F1', jobId: 'J1', route: 'menus', kind: 'no_effect', severity: 'extra steps', strength: 'visual', place: 'New task', words: 'Add task did nothing', evidence: [{ walk: 'J1-menus', line: a.line }] };
  const stands = result(single, jobs, { ...summary(FIX, [{ ...a.route, cite: [a.line] }]), findings: [fact] });
  assert.equal(stands.ok, true, JSON.stringify(stands));
  assert.equal(stands.saved.jobs[0].runs[0].verdict, 'not_done');
  assert.deepEqual(stands.saved.findings[0].anchor, { kind: 'no_effect', path: '/app', control: 'Add task' });

  // the failing path, frozen up to its stop step
  const to = path.join(TMP, 'replays');
  const frozen = JSON.parse(spawnSync(process.execPath, [REPLAY, '--freeze', a.w.out, '--line', String(a.line), '--blocked', '--job', 'J1', '--route', 'menus', '--says', 'Add a task', '--done-when', 'Task saved', '--to', to], { encoding: 'utf8' }).stdout.trim());
  assert.equal(frozen.frozen, true);
  assert.deepEqual(frozen.was, { result: 'done', screenChanged: false, path: '/app' });
  const cli = path.join(path.dirname(createRequire(path.join(PW_DIR, 'noop.js')).resolve('playwright')), 'cli.js');
  // (not spawnSync: this test's own page must keep answering while the spec runs)
  const recheck = async () => {
    const t0 = Date.now();
    const status = await new Promise((resolve) => spawn(process.execPath, [cli, 'test', '-c', to, '--trace', 'off'], { cwd: PW_DIR, stdio: 'ignore' }).on('exit', resolve));
    const outDir = path.join(to, 'out');
    const last = fs.readdirSync(outDir).sort().at(-1);
    return { status, seconds: (Date.now() - t0) / 1000, ...JSON.parse(fs.readFileSync(path.join(outDir, last, 'recheck.json'), 'utf8')) };
  };
  const still = await recheck();
  assert.equal(still.outcome, 'still_there');
  assert.notEqual(still.status, 0);
  page.fixed = true; // the fix ships
  const changed = await recheck();
  assert.equal(changed.outcome, 'changed');
  assert.equal(changed.status, 0);
  assert.ok(still.seconds < 60 && changed.seconds < 60, `a recheck takes seconds (${still.seconds}, ${changed.seconds})`);

  // the confirming blind walk: done-when is on record, so one walk says it
  const second = runDir('green');
  const c = await blocked(second, 'J1-menus');
  const green = result(second, jobs, summary(FIX, [c.route]));
  assert.equal(green.ok, true, JSON.stringify(green));
  assert.deepEqual(green.saved.jobs[0].runs.map((x) => x.verdict), ['done']);
  page.fixed = false;
});
