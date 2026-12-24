// The practice app (practice-app/, started here as a plain Node server; nothing deployed is touched), walked through the
// real driver by a scripted visitor on a phone. Three planted cases: the Save a cookie banner covers, the confirm button
// more than eight screens down, and an easy journey. Skipped without Playwright or without practice-app beside the plugin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { buildResult } from '../connect.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../../..');
const PRACTICE = path.join(root, 'practice-app');
let why = false;
try {
  createRequire(path.join(root, 'noop.js')).resolve('playwright');
} catch {
  why = 'Playwright is not installed here';
}
if (!fs.existsSync(path.join(PRACTICE, 'server.mjs'))) why = 'practice-app is not beside this copy of the plugin';
const opts = { skip: why, timeout: 300000 };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-practice-'));
const children = [];
let APP = '';
const freePort = () => new Promise((resolve) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
before(async () => {
  if (why) return;
  const port = await freePort();
  APP = `http://127.0.0.1:${port}`;
  children.push(spawn(process.execPath, [path.join(PRACTICE, 'server.mjs')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' }));
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${APP}/health`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('practice-app did not start');
});
after(() => {
  for (const c of children) c.kill('SIGKILL');
  fs.rmSync(TMP, { recursive: true, force: true });
});

// the practice app's public demo login (practice-app/CLAUDE.md: public by design)
const account = path.join(TMP, 'demo.account');
fs.writeFileSync(account, 'USERNAME=jobcheck-demo@test.revealwhy.com\nPASSWORD=PracticeDemo2026x\n', { mode: 0o600 });
let nextPort = 7900 + Math.floor(Math.random() * 300);
async function walk(run, name, env = {}) {
  const out = path.join(TMP, run, name);
  fs.mkdirSync(out, { recursive: true });
  nextPort += 25;
  const child = spawn(process.execPath, [path.join(here, '..', 'driver.mjs')], {
    cwd: root,
    env: { ...process.env, ...(!process.env.JC_CHROMIUM && fs.existsSync('/opt/pw-browsers/chromium') ? { JC_CHROMIUM: '/opt/pw-browsers/chromium' } : {}), JC_START: `${APP}/signin`, JC_MODE: 'act', JC_ACT_ORIGINS: APP, JC_OUT: out, JC_OWN_IDS: path.join(out, 'own-ids.json'), JC_RUN_DIR: path.join(TMP, run), JC_PORT: String(nextPort), JC_DEVICE: 'phone', JC_MEASURE: 'off', JC_SETTLE_MS: '2500', JC_SECRET_FILE: account, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  const ready = await new Promise((resolve, reject) => {
    let buf = '';
    let err = '';
    child.stderr.on('data', (c) => (err += c));
    child.stdout.on('data', (c) => {
      buf += c;
      const line = buf.split('\n').find((l) => l.startsWith('{'));
      if (line) resolve(JSON.parse(line));
    });
    child.on('exit', () => reject(new Error(`the driver exited: ${err.slice(0, 300)}`)));
  });
  assert.equal(ready.ready, true, JSON.stringify(ready).slice(0, 300));
  const act = async (a) => JSON.parse(await (await fetch(`http://127.0.0.1:${ready.port}/do`, { method: 'POST', headers: { 'x-jc': ready.token }, body: JSON.stringify(a) })).text());
  const signedIn = await act({ action: 'signin' });
  assert.match(String(signedIn.url), /\/app/, JSON.stringify(signedIn).slice(0, 400));
  return {
    act,
    name,
    log: () => fs.readFileSync(path.join(out, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    /** A person looking for something: scroll down until a control with these words is among those shown, or the driver ends the walk. */
    async lookFor(words, max = 20) {
      let r = await act({ action: 'look' });
      for (let i = 0; i < max && !r.gaveUp && !r.controls?.some((c) => c.includes(words)); i++) r = await act({ action: 'scroll', direction: 'down', why: `looking for ${words}` });
      return r;
    },
    async end() {
      const r = await act({ action: 'stop' });
      child.kill('SIGKILL');
      return r;
    },
  };
}
const result = (run, done_when, routes) =>
  buildResult(path.join(TMP, run), { product: 'Practice app', site: APP, jobs: [{ id: 'J1', role: 'member', goal: 'Get it done', routes }], findings: [] }, { listJobs: [{ id: 'J1', role: 'member', goal: 'Get it done', done_when }] });

test('practice app: the Save under the cookie banner is not among what the visitor is shown, and pressing it is a covered press', opts, async () => {
  const w = await walk('banner', 'J1-menus');
  const r = await w.act({ action: 'open', url: `${APP}/app/settings/profile` });
  assert.match(r.url, /settings\/profile/);
  assert.ok(!r.controls.some((c) => /: Save$/.test(c)), r.controls.join(' | '));
  assert.ok(r.controls.some((c) => /Accept|Reject|cookie/i.test(c)), r.controls.join(' | '));
  const press = await w.act({ action: 'click', name: 'Save' });
  assert.equal(press.covered?.kind, 'consent', JSON.stringify(press).slice(0, 300));
  await w.end();
  const line = w.log().find((l) => l.result === 'covered');
  assert.equal(line.coveredBy.kind, 'consent');
  console.log(`banner: shown controls on the profile page: ${r.controls.join(' | ')}`);
});

test('practice app: the confirm button eight screens down ends as a give-up with numbers, saved as not done (never "skipped")', opts, async () => {
  const w = await walk('far', 'J1-menus', { JC_DONE_WHEN: JSON.stringify(['Handbook confirmed']) });
  const link = await w.lookFor('Team handbook');
  assert.ok(link.controls.some((c) => c.includes('Team handbook')));
  const page = await w.act({ action: 'click', name: 'Team handbook' });
  assert.match(page.url, /handbook/);
  assert.doesNotMatch(page.text, /Confirm you have read it/);
  const last = await w.lookFor('Confirm you have read it', 40);
  assert.ok(last.gaveUp, 'the driver ended the walk before the button was reached');
  assert.equal(last.gaveUp.measure, 'screensSearching');
  assert.equal(last.gaveUp.kind, 'did_not_find');
  assert.ok(last.gaveUp.value >= 3 && last.gaveUp.value < 4);
  const stop = await w.end();
  assert.equal(stop.walk?.interruption ?? null, null);
  // the visitor may call it anything; the record decides
  const r = result('far', ['Handbook confirmed'], [{ route: 'menus', walk: w.name, verdict: 'skipped (budget)', cite: [] }]);
  assert.deepEqual(r.problems, []);
  const run = r.result.jobs[0].runs[0];
  assert.equal(run.verdict, 'not_done');
  assert.equal(run.interruption, undefined);
  assert.match(run.why, /a typical visitor on a phone would have given up here: scrolled 3(\.\d)? screens looking for one thing \(limit 3\)/);
  assert.ok(run.way.some((s) => s.control === 'Team handbook'));
  console.log(`far: ${run.why}`);
});

// lane 4's journey "profile-page": our guard ended it with "the test account would leave the browser", because the form
// sends the signed-in account's own address back to the product
for (const [way, save] of [
  ['Enter', async (w) => w.act({ action: 'key', key: 'Enter' })],
  ['Save, after the banner that covers it is answered', async (w) => {
    const press = await w.act({ action: 'click', name: 'Save' });
    assert.equal(press.covered?.kind, 'consent', JSON.stringify(press).slice(0, 300));
    const banner = press.controls?.find((c) => /Accept/i.test(c)) ?? 'button: Accept';
    await w.act({ action: 'click', name: banner.split(': ').slice(1).join(': '), why: 'the banner lies over Save' });
    return w.act({ action: 'click', name: 'Save' });
  }],
])
  test(`practice app: the name on the profile page is saved with ${way}: no guard of ours stops it, and it is done on record`, opts, async () => {
    const run = `profile-${way.slice(0, 5)}`;
    const w = await walk(run, 'J1-menus', { JC_DEVICE: 'desktop', JC_DONE_WHEN: JSON.stringify(['Profile saved.']) });
    await w.act({ action: 'open', url: `${APP}/app/settings` });
    await w.act({ action: 'click', name: 'Edit your profile on its own page' });
    const typed = await w.act({ action: 'type', label: 'Name', text: 'Robin Demo' });
    assert.equal(typed.refused, undefined, typed.refused);
    const r = await save(w);
    assert.equal(r.stoppedByGuard ?? null, null, r.stoppedByGuard);
    assert.equal(r.refused, undefined, r.refused);
    assert.match(r.text, /Profile saved\./, JSON.stringify(r).slice(0, 400));
    const again = await w.act({ action: 'open', url: `${APP}/app/settings` });
    assert.equal(again.stoppedByGuard ?? null, null);
    const stop = await w.end();
    assert.equal(stop.walk?.interruption ?? null, null);
    assert.ok(!w.log().some((l) => l.result === 'stopped by our guard'));
    const { result: saved, problems } = result(run, ['Profile saved.'], [{ route: 'menus', walk: w.name, verdict: 'done', why: 'The page says the profile is saved.', cite: [r.log] }]);
    assert.deepEqual(problems, []);
    assert.match(saved.jobs[0].runs[0].verdict, /^done/);
  });

test('practice app: doors after the sign-in are counted on a phone, and a refused form that comes back is none', opts, async () => {
  const w = await walk('doors', 'J1-menus');
  const doors = () => JSON.parse(fs.readFileSync(path.join(TMP, 'doors', w.name, 'patience.json'), 'utf8')).total.wrongDoors;
  await w.act({ action: 'open', url: `${APP}/app/tasks` });
  await w.act({ action: 'open', url: `${APP}/app` });
  assert.equal(doors(), 1);
  await w.act({ action: 'open', url: `${APP}/app/tasks/new` });
  const refused = await w.act({ action: 'key', key: 'Tab' }).then(() => w.lookFor('Submit')).then(() => w.act({ action: 'click', name: 'Submit' }));
  assert.match(refused.url, /\/app\/tasks$/, JSON.stringify(refused).slice(0, 300));
  await w.act({ action: 'look' });
  assert.equal(doors(), 1);
  await w.end();
});

test('practice app: an easy journey is still done, inside the budget, with the load of each press on record', opts, async () => {
  // "which plan is my workspace on": two presses, nothing to scroll for, nothing saved
  const w = await walk('easy', 'J1-menus', { JC_DONE_WHEN: JSON.stringify(['Your workspace is on the']) });
  const found = await w.lookFor('Plan');
  assert.ok(found.controls.some((c) => c === 'a: Plan'), found.controls?.join(' | '));
  const plan = await w.act({ action: 'click', name: 'Plan', why: 'the plan should be under Plan', expect: 'the name of my plan' });
  assert.match(plan.text, /Your workspace is on the/, JSON.stringify({ refused: plan.refused, stoppedByGuard: plan.stoppedByGuard, url: plan.url }));
  const stop = await w.end();
  assert.equal(stop.patience.gaveUp, null);
  const last = w.log().filter((l) => l.action === 'click').at(-1);
  const r = result('easy', ['Your workspace is on the'], [{ route: 'menus', walk: w.name, verdict: 'done', why: 'The plan page names the plan.', cite: [last.line] }]);
  assert.deepEqual(r.problems, []);
  const run = r.result.jobs[0].runs[0];
  assert.equal(run.verdict, 'done', run.why);
  assert.deepEqual(run.patience.over, []);
  assert.equal(run.patience.profile.name, 'typical');
  const step = run.steps.find((s) => s.n === last.line);
  assert.equal(step.load.needed.name, 'Plan');
  assert.equal(step.load.needed.firstScreen, true);
  assert.ok(step.candidates.some((c) => c.chosen && c.name === 'Plan'));
  console.log(`easy: most ${JSON.stringify(run.patience.most)}; the press: ${JSON.stringify(step.load.needed)}`);
});
