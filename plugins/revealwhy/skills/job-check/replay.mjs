#!/usr/bin/env node
/**
 * job-check replay: freeze a walk that read "done" into a Playwright spec, so the job can be re-checked on every change.
 *
 *   node replay.mjs --freeze <walk folder> --line <N> --job J1 --route menus --says "<the job>" --done-when "<words>" \
 *        [--done-when "<more words>"] --to <JC_OUT_DIR or .job-check>/replays
 *
 * <walk folder> is one driver's JC_OUT (it holds actions.jsonl and run.json). <N> is the action-log line the verdict cites:
 * the screen that showed the done-when words. The spec replays the walk's actions up to that line, in order, THROUGH
 * job-check's own driver (so every safety rule of the walk still holds), and passes only if each step goes through as it
 * did and the done-when words appear at the end. Its own run folders go to <to>/out/.
 * Run them, from a folder where `require('playwright')` works (as for the driver):
 *   npx playwright test -c <to>      (JC_SECRET_FILE=<account file> if a walk signed in; JC_REPLAY_ACT=1 to replay
 *                                     a walk that acted on the product, which is skipped otherwise)
 * The folder gets its own playwright.config.mjs (testDir: itself), and each spec loads playwright/test from the folder
 * it is run from, so it needs nothing installed next to it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const one = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const many = (k) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : [])).filter(Boolean);
const fail = (m) => {
  console.log(JSON.stringify({ frozen: false, error: m }));
  process.exit(2);
};

if (args[0] !== '--freeze') fail('usage: node replay.mjs --freeze <walk folder> --line <N> --job <id> --route <route> --says "<job>" --done-when "<words>" --to <folder>');
const walk = path.resolve(one('--freeze') ?? '');
const line = Number(one('--line'));
const job = String(one('--job') ?? '');
const route = String(one('--route') ?? 'menus');
const says = String(one('--says') ?? '');
const doneWhen = many('--done-when');
const to = path.resolve(one('--to') ?? '');
if (!/^[A-Za-z0-9_-]{1,40}$/.test(job) || !/^[A-Za-z0-9_-]{1,40}$/.test(route)) fail('--job and --route: letters, digits, - and _ only');
if (!doneWhen.length) fail('--done-when is needed: a replay passes only when those words appear');
if (!one('--to')) fail('--to is needed (the replays folder)');

let lines;
let run;
try {
  lines = fs.readFileSync(path.join(walk, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  run = JSON.parse(fs.readFileSync(path.join(walk, 'run.json'), 'utf8'));
} catch {
  fail(`no actions.jsonl or run.json in ${walk}`);
}
const at = lines.find((l) => l.line === line);
if (!at) fail(`line ${line} is not in the action log`);
if (at.result !== 'done') fail(`line ${line} reads "${at.result}": only a step that went through can be the done screen`);
const upTo = lines.filter((l) => l.line <= line);
const bad = upTo.find((l) => l.result === 'stopped by our guard' || l.result === 'error');
if (bad) fail(`line ${bad.line} reads "${bad.result}": a walk our test stopped is not frozen`);
// the actions that went through; looks, the start and refused tries are left out (they changed nothing)
const KEYS = ['action', 'name', 'near', 'index', 'url', 'direction', 'in', 'until', 'seconds', 'key', 'label', 'option', 'text'];
const steps = upTo
  .filter((l) => l.result === 'done' && !['start', 'look', 'stop'].includes(l.action))
  .map((l) => ({ line: l.line, a: Object.fromEntries(KEYS.filter((k) => l[k] !== undefined).map((k) => [k, ['index', 'seconds'].includes(k) && /^\d+$/.test(l[k]) ? Number(l[k]) : l[k]])) }));
const masked = steps.find((s) => JSON.stringify(s.a).includes('[test account]'));
if (masked) fail(`line ${masked.line} typed the test account outside the sign-in: it cannot be replayed`);
if (!run.JC_START) fail('run.json has no JC_START');

const driver = path.join(path.dirname(fileURLToPath(import.meta.url)), 'driver.mjs');
const name = `${job}-${route}`;
fs.mkdirSync(to, { recursive: true });
const config = path.join(to, 'playwright.config.mjs');
if (!fs.existsSync(config)) fs.writeFileSync(config, "// job-check replays: each spec replays a walk that read done, through job-check's driver.\nexport default { testDir: '.', testMatch: '*.spec.mjs', workers: 1, reporter: 'line' };\n");
const file = path.join(to, `${name}.spec.mjs`);
const J = (x) => JSON.stringify(x, null, 1).replace(/\n/g, '\n');
fs.writeFileSync(
  file,
  `// job-check replay: ${job} (${route})${says ? ` — ${JSON.stringify(says)}` : ''}.
// Frozen ${new Date().toISOString().slice(0, 10)} from ${walk}, action-log lines 1–${line} (the walk read "done").
// It replays the same actions through job-check's own driver, so every safety rule of the walk still holds, and passes
// only if each step goes through and the screen ends with: ${doneWhen.map((w) => JSON.stringify(w)).join(', ')}.
// Run, from a folder where require('playwright') works: npx playwright test -c ${to}
//   (JC_SECRET_FILE=<account file> if it signs in; JC_REPLAY_ACT=1 to replay a walk that acted on the product;
//    JC_DRIVER=<driver.mjs> if the plugin moved)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { test, expect } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright/test');

const DRIVER = process.env.JC_DRIVER ?? ${JSON.stringify(driver)};
const RUN = ${J(run)};
const STEPS = ${J(steps)};
const DONE_WHEN = ${J(doneWhen)};
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', ${JSON.stringify(name)} + '-' + Date.now());

function startDriver() {
  return new Promise((resolve, reject) => {
    // the driver runs as a plain node process: none of the test runner's own loader settings (NODE_OPTIONS, PW_*)
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_OPTIONS' && !/^(PW_|PWTEST|TEST_WORKER|PLAYWRIGHT_(?!BROWSERS_PATH))/.test(k)));
    const env = { ...base, ...RUN, JC_OUT: OUT, JC_OWN_IDS: path.join(OUT, 'own-ids.json'), JC_PORT: String(7800 + Math.floor(Math.random() * 900)), JC_MAX_STEPS: String(STEPS.length + DONE_WHEN.length + 5) };
    const p = spawn(process.execPath, [DRIVER], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    p.stdout.on('data', (c) => {
      buf += c;
      const l = buf.split('\\n').find((x) => x.startsWith('{'));
      if (!l) return;
      const ready = JSON.parse(l);
      if (!ready.ready) return reject(new Error(ready.error ?? 'the driver did not start'));
      const act = async (a) => JSON.parse(await (await fetch(\`http://127.0.0.1:\${ready.port}/do\`, { method: 'POST', headers: { 'x-jc': ready.token }, body: JSON.stringify(a) })).text());
      resolve({ ready, act, stop: async () => { await act({ action: 'stop' }).catch(() => undefined); p.kill(); } });
    });
    p.on('exit', (c) => reject(new Error(\`the driver exited (\${c})\`)));
  });
}

test(${JSON.stringify(`${job} (${route})${says ? `: ${says}` : ''}`)}, async () => {
  test.skip(RUN.JC_MODE === 'act' && process.env.JC_REPLAY_ACT !== '1', 'this walk acted on the product: set JC_REPLAY_ACT=1 to replay it there');
  test.setTimeout(60000 + STEPS.length * 30000);
  const d = await startDriver();
  try {
    let last = d.ready.first;
    for (const s of STEPS) {
      last = await d.act(s.a);
      expect(last.refused ?? last.error ?? null, \`action-log line \${s.line} (\${s.a.action} \${s.a.name ?? s.a.url ?? s.a.label ?? ''})\`).toBeNull();
      expect(last.stoppedByGuard ?? null, \`our test stopped line \${s.line}\`).toBeNull();
    }
    for (const w of DONE_WHEN) {
      const seen = () => [last.text ?? '', ...(last.messagesSeen ?? [])].join(' ');
      if (!seen().includes(w)) last = await d.act({ action: 'wait', seconds: 10, until: w });
      expect(seen(), \`the done-when words "\${w}"\`).toContain(w);
    }
  } finally {
    await d.stop();
  }
});
`,
);
// Opt-in local plan. Watch reads data only, never evaluates a generated test as code.
let watchFile;
if (one('--finding')) {
  if (!one('--product') || !one('--role') || run.JC_MODE==='act' || !['screen','menus'].includes(route))
    fail('Watch requires --product, --role and a read-only screen walk');
  const plan={schema:'job-check-watch/1',job,route:'screen',mode:'look',finding:one('--finding'),
    role:one('--role'),product:one('--product'),start:run.JC_START,device:run.JC_DEVICE==='phone'||run.JC_DEVICE==='tablet'?run.JC_DEVICE:'computer',
    viewport:run.JC_VIEWPORT,steps,words:doneWhen};
  watchFile=path.join(to,name+'-'+one('--finding').replace(/[^a-zA-Z0-9_-]/g,'')+'.watch.json');
  fs.writeFileSync(watchFile,JSON.stringify(plan,null,2),{mode:0o600});
}
console.log(JSON.stringify({ frozen: true, watchFile, spec: file, steps: steps.length, run: `npx playwright test -c ${to}` }));
