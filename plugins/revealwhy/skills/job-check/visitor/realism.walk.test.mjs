// The driver in a real browser, on pages served from this test: what the visitor is shown, what its patience costs, and
// what is recorded. No model: the "visitor" here is a script that does what the test says.
// Needs Playwright where `require('playwright')` works from the repository root; skipped when it is not there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../../..');
let hasBrowser = true;
try {
  createRequire(path.join(root, 'noop.js')).resolve('playwright');
} catch {
  hasBrowser = false;
}

const para = '<p>Quarterly numbers for the team, with notes on what changed and why it matters to the people who read them.</p>';
const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixture</title>
<style>body{font:16px/1.5 sans-serif;margin:16px;color:#111;background:#fff}.btn{display:block;background:#0a6b35;color:#fff;padding:14px 18px;font-size:18px;border-radius:8px;text-decoration:none;text-align:center;margin:16px 0}
.tiny{font-size:10px;color:#c9c9c9;margin-right:6px}</style></head><body>${body}</body></html>`;
const PAGES = {
  '/easy': page('<h1>Tasks</h1><p>Nothing here yet.</p><a class="btn" href="/done">Create task</a>'),
  '/done': page('<h1>Task created</h1><p>Your task is saved.</p><a href="/easy">Back to tasks</a>'),
  // one button, twelve screens down
  '/far': page(`<h1>Report</h1><div style="height:7300px;overflow:hidden">${para.repeat(170)}</div><a class="btn" href="/done">Publish report</a>`),
  // a Save bar docked to the bottom, and a cookie banner docked on top of it
  '/banner': page(`<h1>Profile</h1><label>Name <input name="name" value="Ada"></label>
<div style="position:fixed;left:0;right:0;bottom:0;height:64px;background:#eee"><a class="btn" style="margin:8px" href="/done">Save changes</a></div>
<div id="cookie-banner" style="position:fixed;left:0;right:0;bottom:0;height:140px;background:#222;color:#fff;padding:12px">We use cookies to improve this site. <a href="/banner?ok=1" style="color:#fff">Accept all</a></div>`),
  // ten ordinary links, thirty pale 10 px links, then the one real button (last in the source)
  '/noisy': page(`<h1>Exports</h1><nav>${Array.from({ length: 10 }, (_, i) => `<a href="/noisy?s=${i}" style="display:inline-block;padding:6px 8px">Section ${i + 1}</a>`).join('')}</nav><div>${Array.from({ length: 30 }, (_, i) => `<a class="tiny" href="/noisy?x=${i}">${i === 17 ? 'Export archive' : `ref ${i + 1}`}</a>`).join('')}</div><a class="btn" href="/done">Create task</a>`),
  // three plan cards wider than a phone: the second is cut off, the third is out of sight to the right
  '/wide': page(`<h1>Plans</h1><div style="display:flex;gap:16px;width:1040px">${['Free $0 Starter tasks', 'Team $12 Shared boards', 'Business $29 Audit log'].map((t) => `<section style="flex:0 0 320px;border:1px solid #999;padding:12px;min-height:200px">${t}</section>`).join('')}</div>`),
  // the done-when words further down (once as plain text, once in a product frame), and a message a click does not reach
  '/below': page(`<h1>Plans</h1><p>Pick one.</p><div style="height:2600px">${para.repeat(3)}</div><p>Business has the <b>Audit</b> log</p>`),
  '/below-frame': page('<h1>Preview</h1><div style="height:2600px"></div><iframe src="/framed" style="width:300px;height:200px"></iframe>'),
  '/framed': page('<p>Survey is live</p>'),
  '/toast': page('<h1>Settings</h1><p style="position:fixed;bottom:20px;left:20px;pointer-events:none;background:#222;color:#fff">Settings <b>saved</b>.</p><p>Total: $<b>12</b></p>'),
  // a page wider than a phone, and long: what is to the right is reached by moving sideways at any height
  '/sideways': page(`<h1>Top of page</h1><div style="height:900px"></div><div style="display:flex;width:1040px">${['Free plan', 'Team plan', 'Business plan'].map((t) => `<section style="flex:0 0 346px;height:500px">${t}</section>`).join('')}</div><div style="height:900px"></div>`),
  // a button the visitor saw, that the page then moves below the edge (a message that makes a form longer)
  '/edge': page('<h1>New task</h1><div id="late"></div><a class="btn" href="/done">Save</a><div style="height:900px"></div><script>setTimeout(()=>{document.getElementById("late").style.height="800px"},6000)</script>'),
  // text to read, many screens of it, all different
  '/read': page(`<h1>Handbook</h1>${Array.from({ length: 60 }, (_, i) => `<p>${Array.from({ length: 24 }, (_, k) => `w${i}x${k}`).join(' ')}</p>`).join('')}`),
  // one page, six sections reached by links docked at the top: the words of the page never change, the screen does
  '/onepage': page(`<nav style="position:fixed;top:0;left:0;right:0;background:#fff">${[1, 2, 3, 4, 5, 6].map((i) => `<a href="#s${i}" style="display:inline-block;padding:8px">Part ${i}</a>`).join('')}</nav>${[1, 2, 3, 4, 5, 6].map((i) => `<section id="s${i}" style="height:900px"><h2>Section ${i} heading</h2><p>Text of part ${i}.</p></section>`).join('')}`),
  // a dead end to come back from
  '/doors': page('<h1>Home</h1><a class="btn" href="/door-a">Pricing</a><a class="btn" href="/door-b">About</a><a class="btn" href="/door-c">Blog</a><a class="btn" href="/door-d">Careers</a>'),
};
const MENU = '<nav aria-label="Main"><a href="/menu-tasks">Tasks</a> <a href="/menu-projects">Projects</a> <a href="/menu-settings">Settings</a></nav>';
for (const n of ['home', 'tasks', 'projects', 'settings']) PAGES[`/menu-${n}`] = page(`${MENU}<h1>Screen ${n}</h1><p>Text of ${n}.</p>`);
PAGES['/slow-link'] = page('<h1>Tasks</h1><a class="btn" href="/done?slow=1">Create task</a>');
for (const d of ['a', 'b', 'c', 'd']) PAGES[`/door-${d}`] = page(`<h1>Not it ${d}</h1><p>Nothing to do here.</p>`);

let site;
let origin = '';
const drivers = [];
before(async () => {
  if (!hasBrowser) return;
  site = http.createServer((req, res) => {
    const body = PAGES[new URL(req.url, 'http://x').pathname];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url.includes('slow=1')) return setTimeout(() => res.end(body), 4000);
    res.end(body ?? 'not found');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${site.address().port}`;
});
after(async () => {
  for (const d of drivers) d.kill('SIGKILL');
  await new Promise((r) => (site ? site.close(r) : r()));
});

let nextPort = 7600 + Math.floor(Math.random() * 300);
async function walk(start, env = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-realism-'));
  nextPort += 25;
  const child = spawn(process.execPath, [path.join(here, '..', 'driver.mjs')], {
    cwd: root,
    // a container whose browser is not the one this Playwright downloads names its own (JC_CHROMIUM, or the usual path)
    env: { ...process.env, ...(!process.env.JC_CHROMIUM && fs.existsSync('/opt/pw-browsers/chromium') ? { JC_CHROMIUM: '/opt/pw-browsers/chromium' } : {}), JC_START: origin + start, JC_MODE: 'look', JC_OUT: out, JC_PORT: String(nextPort), JC_DEVICE: 'phone', JC_MEASURE: 'off', JC_SETTLE_MS: '1500', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  drivers.push(child);
  const ready = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error(`the driver did not start: ${buf.slice(0, 300)}`)), 60000);
    child.stdout.on('data', (c) => {
      buf += c;
      const line = buf.split('\n').find((l) => l.startsWith('{"ready"'));
      if (line) {
        clearTimeout(t);
        resolve(JSON.parse(line));
      }
    });
    child.on('exit', () => reject(new Error(`the driver exited: ${buf.slice(0, 300)}`)));
  });
  assert.equal(ready.ready, true);
  const act = (a) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: ready.port, path: '/do', method: 'POST', headers: { 'x-jc': ready.token } }, (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => resolve(JSON.parse(b)));
      });
      req.on('error', reject);
      req.end(JSON.stringify(a));
    });
  const log = () => fs.readFileSync(path.join(out, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const patience = () => JSON.parse(fs.readFileSync(path.join(out, 'patience.json'), 'utf8'));
  const end = async () => {
    const r = await act({ action: 'stop' });
    child.kill('SIGKILL');
    return r;
  };
  return { act, log, patience, end, out };
}
const opts = { skip: hasBrowser ? false : 'Playwright is not installed here', timeout: 180000 };

test('an easy journey is done inside the budget, and the step carries its measured load', opts, async () => {
  const w = await walk('/easy');
  const look = await w.act({ action: 'look' });
  assert.equal(look.controls[0], 'a: Create task');
  const r = await w.act({ action: 'click', name: 'Create task' });
  assert.match(r.text, /Task created/);
  await w.end();
  const p = w.patience();
  assert.equal(p.profile.name, 'typical');
  assert.equal(p.gaveUp, null);
  assert.deepEqual(p.over, []);
  const line = w.log().find((l) => l.action === 'click');
  assert.equal(line.load.needed.firstScreen, true);
  assert.equal(line.load.needed.shown, true);
  assert.equal(line.load.needed.rank, 1);
  assert.ok(line.load.needed.contrast > 2);
  assert.ok(line.load.words > 0 && line.load.controls >= 1);
});

test('a button twelve screens down: not in the words, not hinted at, and the walk ends as a give-up with the numbers', opts, async () => {
  const w = await walk('/far');
  const look = await w.act({ action: 'look' });
  assert.doesNotMatch(look.text, /Publish report/);
  assert.ok(!look.controls.some((c) => /Publish/.test(c)));
  // asking for it by name tells nothing about what is further down
  const guess = await w.act({ action: 'click', name: 'Publish report' });
  assert.ok(guess.refused);
  assert.doesNotMatch(guess.refused, /scroll/i);
  let gave = null;
  let scrolls = 0;
  for (; scrolls < 30 && !gave; scrolls++) {
    const r = await w.act({ action: 'scroll', direction: 'down' });
    if (r.gaveUp) gave = r;
  }
  assert.ok(gave, 'the driver ended the walk');
  assert.equal(gave.gaveUp.measure, 'screensSearching');
  assert.ok(gave.gaveUp.value >= 3 && gave.gaveUp.value < 4);
  assert.match(gave.refused, /a typical visitor on a phone would have given up here: scrolled 3(\.\d)? screens looking for one thing \(limit 3\)/);
  assert.ok(scrolls <= 8, `gave up after ${scrolls} scrolls, long before our own step budget`);
  assert.equal(gave.budget, undefined);
  // only looking and stopping are left
  assert.ok((await w.act({ action: 'scroll', direction: 'down' })).gaveUp);
  await w.end();
  const p = w.patience();
  assert.equal(p.gaveUp.measure, 'screensSearching');
  assert.equal(p.gaveUp.limit, 3);
  const line = w.log().find((l) => l.gaveUp);
  assert.equal(line.gaveUp.measure, 'screensSearching');
  assert.ok(w.log().filter((l) => l.action === 'scroll' && l.scrolledScreens > 0.5).length >= 4);
});

test('the owner can give a role more patience, and reaching the far button is then done with difficulty', opts, async () => {
  const w = await walk('/far', { JC_PATIENCE: '{"profile":"typical","screensSearching":{"limit":40}}' });
  let found = false;
  for (let i = 0; i < 30 && !found; i++) {
    const r = await w.act({ action: 'scroll', direction: 'down' });
    found = r.controls.some((c) => /Publish report/.test(c));
  }
  assert.ok(found);
  const r = await w.act({ action: 'click', name: 'Publish report' });
  assert.match(r.text, /Task created/);
  await w.end();
  const p = w.patience();
  assert.equal(p.gaveUp, null);
  assert.equal(p.profile.changed, true);
  assert.equal(p.over[0].measure, 'screensSearching');
  const line = w.log().find((l) => l.action === 'click');
  assert.equal(line.load.needed.firstScreen, false);
  assert.ok(line.load.needed.screensDown > 8);
  assert.ok(line.load.needed.scrolled > 8);
});

test('what a banner covers is not shown: neither the control nor its words', opts, async () => {
  const w = await walk('/banner');
  const look = await w.act({ action: 'look' });
  assert.ok(!look.controls.some((c) => /Save/.test(c)));
  assert.doesNotMatch(look.text, /Save changes/);
  assert.match(look.text, /We use cookies/);
  // a press on it by name is the driver's own recorded fact, as before
  const r = await w.act({ action: 'click', name: 'Save changes' });
  assert.equal(r.covered.kind, 'consent');
  await w.end();
  assert.equal(w.log().find((l) => l.action === 'click').result, 'covered');
});

test('pale small links do not crowd out the button, yet can be pressed by the name read in the picture', opts, async () => {
  const w = await walk('/noisy');
  const look = await w.act({ action: 'look' });
  assert.equal(look.controls[0], 'a: Create task');
  assert.equal(look.controls.length, 10);
  assert.equal(look.moreControls, 31);
  assert.ok(!look.controls.some((c) => /Export archive/.test(c)), look.controls.join(' | '));
  await w.act({ action: 'click', name: 'Export archive' });
  await w.end();
  const n = w.log().find((l) => l.action === 'click').load.needed;
  assert.equal(n.shown, false);
  assert.ok(n.rank > 10, JSON.stringify(n));
  assert.ok(n.contrast < 2, JSON.stringify(n));
  assert.equal(n.fontPx, 10);
});

test('three wrong doors and a person leaves', opts, async () => {
  const w = await walk('/doors');
  let gave = null;
  for (const name of ['Pricing', 'About', 'Blog', 'Careers']) {
    const r = await w.act({ action: 'click', name });
    if (r.gaveUp) {
      gave = r;
      break;
    }
    await w.act({ action: 'back' });
  }
  assert.equal(gave.gaveUp.measure, 'wrongDoors');
  assert.equal(gave.gaveUp.value, 3);
  await w.end();
});

test('with JC_REALISM=off the driver answers as it did before (for comparing)', opts, async () => {
  const w = await walk('/far', { JC_REALISM: 'off' });
  const look = await w.act({ action: 'look' });
  assert.equal(look.moreControls, undefined);
  const guess = await w.act({ action: 'click', name: 'Publish report' });
  assert.match(guess.refused, /scroll to it first/);
  await w.end();
  assert.equal(fs.existsSync(path.join(w.out, 'patience.json')), false);
});

test('a phone page wider than the screen: only what is in view is given, not what lies to the right or below the visible area', opts, async () => {
  const w = await walk('/wide');
  const look = await w.act({ action: 'look' });
  assert.match(look.text, /Free \$0/);
  assert.doesNotMatch(look.text, /Business|Audit log/, look.text);
  await w.end();
});

test('on a one-page site, a press that moves the screen to a new part is progress, though the page\'s words did not change', opts, async () => {
  const w = await walk('/onepage');
  for (let i = 2; i <= 6; i++) {
    const r = await w.act({ action: 'click', name: `Part ${i}` });
    assert.equal(r.gaveUp, undefined, `refused at part ${i}`);
    assert.equal(r.refused, undefined);
  }
  const stop = await w.end();
  assert.equal(stop.patience.gaveUp, null);
  assert.equal(stop.patience.most.noProgress, 0);
});

test('the time of a press is the product\'s: our own scroll to the button is not in it, and the log and the patience record hold one number', opts, async () => {
  const w = await walk('/easy');
  await w.act({ action: 'click', name: 'Create task' });
  const plain = w.log().at(-1);
  await w.end();
  const w2 = await walk('/edge');
  // the visitor sees the button, and the page moves it off before the press (the driver scrolls to it)
  await new Promise((r) => setTimeout(r, 6000));
  await w2.act({ action: 'click', name: 'Save' });
  await w2.end();
  const far = w2.log().find((l) => l.action === 'click');
  assert.equal(far.result, 'done', JSON.stringify(far).slice(0, 300));
  assert.ok(Math.abs(far.ms - plain.ms) < 700, `${far.ms} against ${plain.ms}`);
  // a slow answer: the same two numbers in the log line and in the record
  const w3 = await walk('/slow-link');
  await w3.act({ action: 'click', name: 'Create task' });
  await w3.end();
  const line = w3.log().find((l) => l.action === 'click');
  const rec = w3.patience();
  assert.ok(line.waited.seconds > 3 && line.waited.seconds < 6, JSON.stringify(line.waited));
  assert.equal(line.waited.beyond, Math.round((line.waited.seconds - 2) * 10) / 10);
  assert.equal(rec.total.secondsWaited, line.waited.beyond);
  assert.deepEqual(rec.waits, [{ step: line.step, control: 'Create task', ...line.waited }]);
});

test('scrolling on to read costs less than looking for a control, by the visitor\'s own reason and new words in view', opts, async () => {
  const w = await walk('/read');
  for (let i = 0; i < 4; i++) assert.equal((await w.act({ action: 'scroll', direction: 'down', why: 'reading the next section' })).gaveUp, undefined);
  let p = w.patience();
  assert.ok(p.total.screensSearching < 1 && p.screensRead > 2.5, JSON.stringify([p.total, p.screensRead]));
  assert.equal(w.log().at(-1).reading, true);
  await w.act({ action: 'scroll', direction: 'down', why: 'looking for the confirm button' });
  assert.equal(w.log().at(-1).reading, undefined);
  p = w.patience();
  assert.ok(p.total.screensSearching > 1.2);
  await w.end();
});

test('reading is told by the text that came into view, also on a page that repeats itself; going back up over it is not reading', opts, async () => {
  const w = await walk('/far'); // one paragraph, 170 times
  for (let i = 0; i < 4; i++) await w.act({ action: 'scroll', direction: 'down', why: 'reading the next section' });
  assert.equal(w.log().filter((l) => l.reading).length, 4);
  await w.act({ action: 'scroll', direction: 'up', why: 'reading on' });
  assert.equal(w.log().at(-1).reading, undefined);
  await w.end();
});

test('on a phone, a screen opened from the menu and left through the menu is a wrong door', opts, async () => {
  const w = await walk('/menu-home');
  for (const name of ['Tasks', 'Projects', 'Settings']) await w.act({ action: 'click', name });
  assert.equal(w.patience().total.wrongDoors, 2);
  await w.act({ action: 'open', url: '/menu-home' }); // back by address
  assert.equal(w.patience().total.wrongDoors, 3);
  await w.end();
});

test('a swipe moves what a finger moves, a scroll moves the view; sideways keeps the height and costs its own distance', opts, async () => {
  const w = await walk('/sideways', { JC_PATIENCE: '{"screensSearching":{"limit":90},"noProgress":{"limit":90}}' });
  const last = () => w.log().at(-1);
  for (let i = 0; i < 2; i++) await w.act({ action: 'scroll', direction: 'down' });
  let r = await w.act({ action: 'look' });
  assert.match(r.text, /Free plan/);
  // a finger moving right at the left edge: nothing is further left, and the browser does not leave the page for it
  r = await w.act({ action: 'swipe', direction: 'right' });
  assert.equal(last().scrolledScreens, 0);
  r = await w.act({ action: 'swipe', direction: 'left' });
  assert.match(r.text, /Team plan/);
  assert.doesNotMatch(r.text, /Top of page/);
  assert.ok(last().scrolledScreens > 0.6 && last().scrolledScreens < 0.8, String(last().scrolledScreens));
  r = await w.act({ action: 'swipe', direction: 'right' });
  assert.match(r.text, /Free plan/);
  assert.doesNotMatch(r.text, /Top of page/);
  r = await w.act({ action: 'scroll', direction: 'right' });
  assert.match(r.text, /Team plan/);
  // up and down the same way: a finger moving down brings back what is above
  await w.act({ action: 'scroll', direction: 'left' });
  for (let i = 0; i < 2; i++) r = await w.act({ action: 'swipe', direction: 'down' });
  assert.match(r.text, /Top of page/);
  for (let i = 0; i < 2; i++) r = await w.act({ action: 'swipe', direction: 'up' });
  assert.match(r.text, /Free plan/);
  await w.end();
});

const doneRecord = (w) => JSON.parse(fs.readFileSync(path.join(w.out, 'walk.json'), 'utf8')).doneWhen.seen;

test('done-when words below the fold are not "on screen at the start": they are seen when the visitor scrolls to them', opts, async () => {
  for (const [start, words] of [['/below', 'the Audit log'], ['/below-frame', 'Survey is live']]) {
    const w = await walk(start, { JC_DONE_WHEN: JSON.stringify([words]), JC_PATIENCE: 'patient' });
    assert.deepEqual(w.log()[0].doneWhen, [false], `${start}: not there at the start`);
    await w.act({ action: 'look' });
    assert.deepEqual(doneRecord(w), [null], `${start}: not seen while it is below the fold`);
    let at = null;
    for (let i = 0; i < 8 && !at; i++) {
      const r = await w.act({ action: 'scroll', direction: 'down' });
      if (r.text.includes(words)) at = r.log;
    }
    assert.ok(at, `${start}: the visitor was given the words`);
    await w.end();
    assert.deepEqual(doneRecord(w), [{ step: at, onScreenAtStart: false }], start);
  }
});

test('done-when words in view at the start still show nothing, also in a message no press can land on', opts, async () => {
  const w = await walk('/toast', { JC_DONE_WHEN: '["Settings saved.","Total: $12"]' });
  await w.end();
  assert.deepEqual(doneRecord(w), [{ step: 1, onScreenAtStart: true }, { step: 1, onScreenAtStart: true }]);
});

test('counting stops at the very step where the driver saw the journey done', opts, async () => {
  const w = await walk('/easy', { JC_DONE_WHEN: '["Task created"]' });
  await w.act({ action: 'click', name: 'Create task' });
  await w.act({ action: 'back' });
  const stop = await w.end();
  assert.equal(stop.patience.finishedAt, w.log().find((l) => l.action === 'click').step);
  assert.equal(stop.patience.total.noProgress, 0);
  assert.equal(stop.patience.total.wrongDoors, 0);
});

test('a phone and a tablet have no End, Home or Page key: it is not offered, and it moves and costs nothing', opts, async () => {
  for (const device of ['phone', 'tablet']) {
    const w = await walk('/far', { JC_DEVICE: device });
    for (const key of ['End', 'Home', 'PageDown', 'PageUp']) {
      const r = await w.act({ action: 'key', key });
      assert.match(r.refused, new RegExp(`a ${device} has no ${key} key`));
    }
    assert.doesNotMatch((await w.act({ action: 'key', key: 'F5' })).refused, /End|Home|Page/);
    assert.ok(!(await w.act({ action: 'look' })).controls.some((c) => /Publish/.test(c)), 'the page did not move');
    const stop = await w.end();
    assert.deepEqual(stop.patience.total, { screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 });
  }
});

test('on a computer the distance a key travels is scrolling: End, Page Down, Space and the arrows', opts, async () => {
  const w = await walk('/far', { JC_DEVICE: 'desktop', JC_PATIENCE: '{"screensSearching":{"limit":90}}' });
  let had = 0;
  for (const key of ['PageDown', 'Space', 'ArrowDown', 'End', 'Home']) {
    const r = await w.act({ action: 'key', key });
    assert.equal(r.refused, undefined, key);
    const line = w.log().at(-1);
    assert.ok(line.scrolledScreens > 0, `${key} is measured`);
    const now = w.patience().total.screensSearching;
    assert.ok(now > had || key === 'ArrowDown', `${key} is counted`);
    had = now;
  }
  assert.ok(had > 12, String(had));
  assert.equal(w.patience().total.noProgress, 0);
  await w.end();
});

test('a control that was reached is pressed: the search ends there, and the journey is done with difficulty, not refused', opts, async () => {
  const w = await walk('/far', { JC_DEVICE: 'desktop' });
  const end = await w.act({ action: 'key', key: 'End' });
  assert.ok(end.controls.some((c) => /Publish report/.test(c)));
  const r = await w.act({ action: 'click', name: 'Publish report' });
  assert.equal(r.gaveUp, undefined);
  assert.match(r.text, /Task created/);
  const stop = await w.end();
  assert.equal(stop.patience.gaveUp, null);
  assert.equal(stop.patience.over[0].measure, 'screensSearching');
  assert.ok(stop.patience.over[0].value > 8);
  // but looking on after the limit, for something that is not on the screen, is still the give-up
  const w2 = await walk('/far', { JC_DEVICE: 'desktop' });
  await w2.act({ action: 'key', key: 'End' });
  const no = await w2.act({ action: 'click', name: 'Something else' });
  assert.equal(no.gaveUp.measure, 'screensSearching');
  await w2.end();
});

test('a give-up on a screen where a banner covers a control says what was covered and by what', opts, async () => {
  const w = await walk('/banner', { JC_PATIENCE: '{"noProgress":{"limit":2}}' });
  await w.act({ action: 'click', name: 'Name' });
  await w.act({ action: 'click', name: 'Profile' });
  const r = await w.act({ action: 'click', name: 'Profile' });
  assert.equal(r.gaveUp.measure, 'noProgress');
  assert.deepEqual(r.gaveUp.covered.map((c) => [c.control, c.by.kind]), [['Save changes', 'consent']]);
  assert.match(r.gaveUp.covered[0].by.words, /We use cookies/);
  assert.match(r.refused, /"Save changes" was on that screen under a cookie banner/);
  await w.end();
  assert.equal(w.patience().gaveUp.covered[0].control, 'Save changes');
});
