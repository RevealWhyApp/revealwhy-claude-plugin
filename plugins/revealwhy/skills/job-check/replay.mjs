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
 *
 * A walk that read "not done" is frozen too, up to the step it stopped at:
 *   node replay.mjs --freeze <walk folder> --line <the stop step> --blocked --job J1 --route menus --says "<the job>" \
 *        --done-when "<words>" --to <folder>
 * That spec (<job>-<route>.blocked.spec.mjs) replays the path to the stop step, takes that step again and compares what
 * the driver logs for it with what it logged in the walk (its result, whether the screen changed, the screen it ended on).
 * The same outcome, with the done-when words still absent, is "still there": the spec fails, in seconds, and no walk is
 * needed. A different outcome is "changed": the spec passes, and ONE blind walk then confirms the fix. A path that no
 * longer replays is "cannot replay": walk the journey again blind. Each run also writes recheck.json beside its run folder.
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
const blocked = args.includes('--blocked');
if (blocked && one('--finding')) fail('--blocked and --finding do not go together: a watch replays a path that read done');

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
if (blocked && ['start', 'stop'].includes(at.action)) fail(`line ${line} is the walk's ${at.action}: name the step the walk stopped at`);
if (blocked && at.result === 'stopped by our guard') fail(`line ${line} reads "stopped by our guard": our test stopped that step, not the product, so there is nothing of the product to recheck`);
if (!blocked && at.result !== 'done') fail(`line ${line} reads "${at.result}": only a step that went through can be the done screen (a walk that read not done is frozen with --blocked)`);
// a blocked walk: the path is every line before the stop step; the stop step itself is taken again and compared
const upTo = lines.filter((l) => (blocked ? l.line < line : l.line <= line));
const bad = upTo.find((l) => l.result === 'stopped by our guard' || l.result === 'error');
if (bad) fail(`line ${bad.line} reads "${bad.result}": a walk our test stopped is not frozen`);
// the actions that went through; looks, the start and refused tries are left out (they changed nothing)
const KEYS = ['action', 'name', 'near', 'index', 'url', 'direction', 'in', 'until', 'seconds', 'key', 'label', 'option', 'text'];
const steps = upTo
  .filter((l) => l.result === 'done' && !['start', 'look', 'stop'].includes(l.action))
  .map((l) => ({ line: l.line, a: Object.fromEntries(KEYS.filter((k) => l[k] !== undefined).map((k) => [k, ['index', 'seconds'].includes(k) && /^\d+$/.test(l[k]) ? Number(l[k]) : l[k]])) }));
const actionOf = (l) => Object.fromEntries(KEYS.filter((k) => l[k] !== undefined).map((k) => [k, ['index', 'seconds'].includes(k) && /^\d+$/.test(l[k]) ? Number(l[k]) : l[k]]));
// A screen's path with record ids taken out (witness.mjs pathKey; written out again in the spec, which stands alone).
const pathKey = (address) => {
  let p = String(address ?? '');
  try { p = new URL(p).pathname; } catch { p = p.replace(/[?#].*$/, ''); }
  return p.split('/').map((x) => (/^(\d+|[0-9a-f-]{8,}|[A-Za-z0-9_-]{16,})$/.test(x) && /\d/.test(x) ? ':id' : x)).join('/').replace(/\/+$/, '');
};
const probe = blocked ? { line: at.line, a: actionOf(at) } : null;
const was = blocked ? { result: at.result, screenChanged: at.screenChanged ?? null, path: pathKey(at.pathAfter ?? at.screen ?? '') } : null;
if (probe) steps.push(probe); // checked for the test account like every step; taken out again below
const masked = steps.find((s) => JSON.stringify(s.a).includes('[test account]'));
if (masked) fail(`line ${masked.line} typed the test account outside the sign-in: it cannot be replayed`);
if (!run.JC_START) fail('run.json has no JC_START');
if (probe) steps.pop();

const driver = path.join(path.dirname(fileURLToPath(import.meta.url)), 'driver.mjs');
const name = blocked ? `${job}-${route}.blocked` : `${job}-${route}`;
fs.mkdirSync(to, { recursive: true });
const config = path.join(to, 'playwright.config.mjs');
if (!fs.existsSync(config)) fs.writeFileSync(config, "// job-check replays: each spec replays a walk that read done, through job-check's driver.\nexport default { testDir: '.', testMatch: '*.spec.mjs', workers: 1, reporter: 'line' };\n");
const file = path.join(to, `${name}.spec.mjs`);
const J = (x) => JSON.stringify(x, null, 1).replace(/\n/g, '\n');
const START_DRIVER = `function startDriver() {
  return new Promise((resolve, reject) => {
    // the driver runs as a plain node process: none of the test runner's own loader settings (NODE_OPTIONS, PW_*)
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_OPTIONS' && !/^(PW_|PWTEST|TEST_WORKER|PLAYWRIGHT_(?!BROWSERS_PATH))/.test(k)));
    const env = { ...base, ...RUN, JC_OUT: OUT, JC_OWN_IDS: path.join(OUT, 'own-ids.json'), JC_PORT: String(7800 + Math.floor(Math.random() * 900)), JC_MAX_STEPS: String(STEPS.length + DONE_WHEN.length + 6) };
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
}`;
if (blocked) {
  fs.writeFileSync(
    file,
    `// job-check recheck of a blocked path: ${job} (${route})${says ? ` — ${JSON.stringify(says)}` : ''}.
// Frozen ${new Date().toISOString().slice(0, 10)} from ${walk}: the walk read "not done" and stopped at action-log line ${line}.
// It replays lines 1–${line - 1} through job-check's own driver (every safety rule of the walk still holds), takes the stop
// step again and compares what the driver logs for it with the walk's own log line:
//   still there   the same result, the same screen change, the same screen, and no done-when words: this spec FAILS
//   changed       anything else: this spec passes, and ONE blind walk then confirms the fix
//   cannot replay a step before the stop step no longer goes through: this spec fails; walk the journey again blind
// Each run writes recheck.json ({outcome, was, now}) into its run folder under out/.
// Run, from a folder where require('playwright') works: npx playwright test -c ${to}
//   (JC_SECRET_FILE=<account file> if it signs in; JC_REPLAY_ACT=1 to replay a walk that acted on the product;
//    JC_DRIVER=<driver.mjs> if the plugin moved)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { test, expect } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright/test');

const DRIVER = process.env.JC_DRIVER ?? ${JSON.stringify(driver)};
const RUN = ${J(run)};
const STEPS = ${J(steps)};
const PROBE = ${J(probe)};
const WAS = ${J(was)};
const DONE_WHEN = ${J(doneWhen)};
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', ${JSON.stringify(name)} + '-' + Date.now());

${START_DRIVER}
const pathKey = (address) => {
  let p = String(address ?? '');
  try { p = new URL(p).pathname; } catch { p = p.replace(/[?#].*$/, ''); }
  return p.split('/').map((x) => (/^(\\d+|[0-9a-f-]{8,}|[A-Za-z0-9_-]{16,})$/.test(x) && /\\d/.test(x) ? ':id' : x)).join('/').replace(/\\/+$/, '');
};

test(${JSON.stringify(`${job} (${route}) blocked at line ${line}${says ? `: ${says}` : ''}`)}, async () => {
  test.skip(RUN.JC_MODE === 'act' && process.env.JC_REPLAY_ACT !== '1', 'this walk acted on the product: set JC_REPLAY_ACT=1 to replay it there');
  test.setTimeout(60000 + (STEPS.length + 1) * 30000);
  const d = await startDriver();
  const verdict = { outcome: 'cannot_replay', line: PROBE.line, was: WAS, now: null, why: '' };
  try {
    let last = d.ready.first;
    for (const s of STEPS) {
      last = await d.act(s.a);
      if (last.refused || last.error || last.stoppedByGuard) {
        verdict.why = \`action-log line \${s.line} (\${s.a.action} \${s.a.name ?? s.a.url ?? s.a.label ?? ''}) no longer goes through\`;
        return;
      }
    }
    last = await d.act(PROBE.a);
    if (last.stoppedByGuard) {
      verdict.why = 'our test stopped the stop step this time';
      return;
    }
    const logged = fs.readFileSync(path.join(OUT, 'actions.jsonl'), 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.line === last.log) ?? {};
    verdict.now = { result: logged.result ?? null, screenChanged: logged.screenChanged ?? null, path: pathKey(logged.pathAfter ?? logged.screen ?? '') };
    const seen = [last.text ?? '', ...(last.messagesSeen ?? [])].join(' ').toLowerCase();
    const words = DONE_WHEN.every((w) => seen.includes(w.toLowerCase()));
    const same = verdict.now.result === WAS.result && verdict.now.screenChanged === WAS.screenChanged && verdict.now.path === WAS.path;
    verdict.outcome = same && !words ? 'still_there' : 'changed';
    verdict.why = verdict.outcome === 'still_there' ? 'the stop step did what it did in the walk, and the done-when words are not on the screen' : words ? 'the done-when words are on the screen now' : 'the stop step no longer does what it did in the walk';
  } finally {
    await d.stop();
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'recheck.json'), JSON.stringify(verdict, null, 1));
    console.log('recheck ' + JSON.stringify(verdict));
    expect(verdict.outcome, verdict.outcome === 'still_there' ? \`STILL THERE at line \${PROBE.line}: \${verdict.why}\` : \`CANNOT REPLAY: \${verdict.why}; walk the journey again blind\`).toBe('changed');
  }
});
`,
  );
  console.log(JSON.stringify({ frozen: true, blocked: true, spec: file, steps: steps.length, stopStep: line, was, run: `npx playwright test -c ${to}` }));
  process.exit(0);
}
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
