#!/usr/bin/env node
/**
 * job-check's chain runner: one variant of a prepared scenario, walked as one story.
 *
 * It starts one driver per role from the prepared settings and lets a visitor do each leg in order. A finished side
 * starts the next side: no handover holds a leg back. The runner is the witness of every handover. After a sending
 * leg it looks at the sender's screen for the reference; then at the receiving mailbox page, until the reference is
 * there or the time it may take has passed; and it reads every screen of the receiving leg for the same reference.
 * Each look keeps its frame and its time. A visitor's words decide none of it. A handover the receiving side never
 * met is the result "lost in the handover". The events go to <run>/<variant>/events.jsonl and the story
 * (journey-story/1, story.mjs) to <run>/<variant>/story.json.
 *
 *   import { runVariant } from './chain.mjs'
 *   const story = await runVariant(ready, 'delegated', { visit })
 *   // visit({ leg, brief, drive, handovers }) does one leg with drive(action) and returns
 *   // { understood?: 'yes'|'no', difficulty?: string, refused?: string, by?: 'agent'|'simulation', shows?: path }
 *
 * With blind visitors (the assistant coordinates, a fresh job-check-visitor does each leg through the driver's curl):
 *   node chain.mjs begin  --plan <run>/scenario-ready.json --variant <id> --leg <id>
 *        starts the role's browser if it is not running and answers the brief and the visitor's port and token;
 *        or says why this leg does not start (the side before it did not finish, or something is missing)
 *   node chain.mjs end    --plan … --variant <id> --leg <id> [--understood yes|no] [--difficulty "<why>"] [--refused "<the driver's words>"]
 *        after the visitor stopped: reads the screen for the done-when words, witnesses each handover, and names the next leg
 *   node chain.mjs finish --plan … --variant <id>      stops the browsers and saves the story
 *
 *   node chain.mjs story   --plan <run>/scenario-ready.json --variant <id>   the saved story of one variant
 *   node chain.mjs compare --plan <run>/scenario-ready.json                   every variant, side by side
 *
 * The driver's rules are untouched: what it refuses stays refused, and the refusal is the recorded reason.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareStories, observed, storyOf } from './story.mjs';
import { planOf } from './scenario.mjs';

const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KEEP = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ', 'NODE_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'JC_ACCOUNT_DIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Start the driver of one role: a clean environment with the prepared settings and the role's own account variables. */
export const connectDriver = ({ port, token, out }) => {
  const drive = async (action) => (await fetch(`http://127.0.0.1:${port}/do`, { method: 'POST', headers: { 'x-jc': token }, body: JSON.stringify(action) })).json();
  return { ready: true, port, token, out, drive, stop: () => drive({ action: 'stop' }).catch(() => null) };
};

/** The same, left running after this process ends (for a walk the assistant coordinates step by step). */
export async function startDetached(spec, { environ = process.env, timeoutMs = 60000 } = {}) {
  const env = Object.fromEntries([...KEEP, ...(spec.accountVars ?? [])].filter((k) => environ[k] !== undefined).map((k) => [k, environ[k]]));
  fs.mkdirSync(spec.env.JC_RUN_DIR, { recursive: true });
  const logFile = path.join(spec.env.JC_RUN_DIR, `${spec.role}.driver.log`);
  const fd = fs.openSync(logFile, 'w', 0o600);
  const child = spawn(process.execPath, [path.join(HERE, 'driver.mjs')], { cwd: spec.cwd ?? process.cwd(), env: { ...env, ...spec.env }, stdio: ['ignore', fd, fd], detached: true });
  child.unref();
  let gone = false;
  child.on('exit', () => (gone = true));
  for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(200)) {
    const line = fs.readFileSync(logFile, 'utf8').split('\n').find((l) => l.includes('"ready"'));
    if (line) {
      const first = JSON.parse(line);
      return first.ready ? { ...connectDriver({ port: first.port, token: first.token, out: spec.env.JC_OUT }), pid: child.pid } : { ready: false, error: String(first.error) };
    }
    if (gone) break;
  }
  return { ready: false, error: fs.readFileSync(logFile, 'utf8').split('\n').find((l) => l.trim() && !/^\s*(at |node:|\^)/.test(l))?.trim().slice(0, 200) || 'the driver was not ready in time' };
}

export async function startDriver(spec, { environ = process.env, timeoutMs = 60000 } = {}) {
  const env = Object.fromEntries([...KEEP, ...(spec.accountVars ?? [])].filter((k) => environ[k] !== undefined).map((k) => [k, environ[k]]));
  const child = spawn(process.execPath, [path.join(HERE, 'driver.mjs')], { cwd: spec.cwd ?? process.cwd(), env: { ...env, ...spec.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (c) => (err = (err + c).slice(-2000)));
  const first = await new Promise((resolve) => {
    let buf = '';
    const done = (v) => resolve(v);
    child.stdout.on('data', (c) => {
      buf += c;
      const line = buf.split('\n').find((l) => l.includes('"ready"'));
      if (!line) return;
      try {
        done(JSON.parse(line));
      } catch {
        done({ ready: false, error: 'the driver\'s first line did not read' });
      }
    });
    child.on('exit', () => done({ ready: false, error: err.split('\n').find((l) => l.trim() && !/^\s*(at |node:|\^)/.test(l))?.trim().slice(0, 200) || 'the driver stopped before it was ready' }));
    setTimeout(() => done({ ready: false, error: 'the driver was not ready in time' }), timeoutMs);
  });
  if (!first.ready) {
    child.kill();
    return { ready: false, error: String(first.error ?? 'the driver did not start') };
  }
  const drive = async (action) => {
    const r = await fetch(`http://127.0.0.1:${first.port}/do`, { method: 'POST', headers: { 'x-jc': first.token }, body: JSON.stringify(action) });
    return r.json();
  };
  return { ready: true, port: first.port, token: first.token, drive, out: spec.env.JC_OUT,
    stop: async () => {
      const last = await drive({ action: 'stop' }).catch(() => null);
      await Promise.race([new Promise((r) => child.on('exit', r)), sleep(5000)]);
      child.kill();
      return last;
    } };
}

/** The events of one variant, kept as they happen, and its story on demand. */
export function openStory(ready, variantId) {
  const plan = planOf(ready, variantId);
  const dir = ready.variants.find((v) => v.id === variantId).runDir;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'events.jsonl');
  const events = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return {
    plan, dir, events,
    record(e) {
      const event = { at: new Date().toISOString(), ...e };
      events.push(event);
      fs.appendFileSync(file, JSON.stringify(event) + '\n');
      return event;
    },
    save() {
      const story = storyOf(plan, events);
      fs.writeFileSync(path.join(dir, 'story.json'), JSON.stringify(story, null, 1));
      return story;
    },
  };
}

export const mailboxUrl = (ready, address) => new URL(String(ready.mailboxPage).replace('{address}', encodeURIComponent(address)), ready.site).toString();

/** Look through a driver (after opening an address, when given) and record one side of a handover. */
async function look(st, handover, side, driver, { open, by } = {}) {
  const a = await driver.drive(open ? { action: 'open', url: open } : { action: 'look' });
  if (a?.refused || !a?.screenshot) return { refused: String(a?.refused ?? a?.error ?? 'the driver gave no screen') };
  return st.record(observed({ handover, side, text: a.text ?? '', frame: a.screenshot, screen: a.url ? new URL(a.url).pathname : undefined, record: a.title, root: st.dir, by }));
}

/** Did what the leg sends leave? The reference must be on the sender's own screen, in a frame. */
export async function witnessLeft(st, handover, driver, { shows } = {}) {
  let e = await look(st, handover, 'left', driver);
  if (!e.refused && !e.sawReference && shows) e = await look(st, handover, 'left', driver, { open: shows });
  return e;
}

/** Is it in the receiving mailbox? Looked for until it is there or the time it may take has passed. */
export async function witnessMailbox(st, ready, variant, handover, driver, { leftAt, pollMs = 2000 } = {}) {
  const open = mailboxUrl(ready, variant.roles.find((r) => r.id === handover.toRole).mailbox);
  const deadline = Date.parse(leftAt) + handover.withinSeconds * 1000;
  for (;;) {
    const e = await look(st, handover, 'arrived', driver, { open, by: 'mailbox' });
    if (e.refused) return st.record({ kind: 'unproven', handover: handover.id, reason: `the receiving mailbox could not be opened: ${e.refused}`.slice(0, 200) });
    if (e.sawReference || Date.parse(e.at) >= deadline) return e;
    await sleep(Math.max(200, Math.min(pollMs, deadline - Date.now())));
  }
}

/** Is the leg finished? The done-when words are on the role's screen now, read by the driver. */
export async function witnessFinished(leg, driver) {
  const a = await driver.drive({ action: 'look' });
  const text = String(a?.text ?? '').toLowerCase();
  const seen = leg.done_when.map((w) => text.includes(String(w).toLowerCase()));
  return { finished: seen.every(Boolean), seen, frame: a?.screenshot ?? null, step: a?.step ?? null, answer: a };
}

/** Why a leg does not start now, or null. A finished side starts the next side; only an unfinished one holds it back. */
export function heldBack(st, leg) {
  if (leg.state === 'refused') return `missing: ${leg.missing}`;
  if (!leg.after) return null;
  const before = st.events.filter((e) => e.kind === 'leg_ended' && e.leg === leg.after).at(-1);
  return before?.finished === 'yes' ? null : `the side before it (${leg.after}) did not finish`;
}

/** After a leg's visit: read what proves or disproves it. `met` says the runner already saw the inbound reference. */
export async function endLeg(st, ready, v, leg, driver, said = {}, { met = false } = {}) {
  const inbound = v.handovers.find((h) => h.to === leg.id), outbound = v.handovers.filter((h) => h.from === leg.id);
  const fin = await witnessFinished(leg, driver);
  const a = fin.answer ?? {};
  // the receiving side's last screen is kept: the look that showed what was sent, or the look that did not
  if (inbound && !met && fin.frame && (inbound.channel === 'screen' || String(a.text ?? '').includes(inbound.reference)))
    st.record(observed({ handover: inbound, side: 'arrived', text: a.text ?? '', frame: fin.frame, screen: a.url ? new URL(a.url).pathname : undefined, record: a.title, root: st.dir, by: 'screen' }));
  const ended = st.record({ kind: 'leg_ended', leg: leg.id, finished: said.refused ? 'could_not_tell' : fin.finished ? 'yes' : 'no', understood: said.understood ?? 'not_checked', by: said.by ?? 'agent',
    ...(said.refused ? { reason: String(said.refused).slice(0, 200) } : !fin.finished ? { reason: 'the words that show it is done were not on the screen' } : {}),
    ...(said.difficulty ? { difficulty: String(said.difficulty).slice(0, 200) } : {}),
    steps: fin.step, frames: fin.frame ? [path.relative(st.dir, fin.frame)] : [] });
  for (const h of outbound) {
    const left = await witnessLeft(st, h, driver, { shows: said.sent?.[h.id] });
    if (left.refused) st.record({ kind: 'unproven', handover: h.id, reason: left.refused.slice(0, 200) });
    else if (h.channel === 'mailbox_page' && h.planned === 'provable') await witnessMailbox(st, ready, v, h, driver, { leftAt: left.at });
    else if (h.channel !== 'screen') st.record({ kind: 'unproven', handover: h.id, reason: h.reason ?? 'no reader for run mailboxes on this machine' });
  }
  return ended;
}

/** Walk one variant. `visit` does a leg; everything that proves or disproves it is read here. */
export async function runVariant(ready, variantId, { visit, environ = process.env, log = () => {} } = {}) {
  const v = ready.variants.find((x) => x.id === variantId);
  if (!v) throw Error(`no variant "${variantId}"`);
  const st = openStory(ready, variantId);
  const drivers = new Map();
  const driverOf = async (role) => {
    if (!drivers.has(role)) drivers.set(role, await startDriver(v.drivers[role], { environ }));
    return drivers.get(role);
  };
  try {
    for (const leg of v.legs) {
      const held = heldBack(st, leg);
      if (held) {
        if (leg.state === 'refused') st.record({ kind: 'leg_skipped', leg: leg.id, reason: held });
        continue;
      }
      const driver = await driverOf(leg.role);
      st.record({ kind: 'leg_started', leg: leg.id });
      if (!driver.ready) {
        st.record({ kind: 'leg_ended', leg: leg.id, finished: 'could_not_tell', understood: 'not_checked', reason: `the browser did not start: ${driver.error}` });
        continue;
      }
      log(`${variantId} ${leg.id} (${leg.role})`);
      const inbound = v.handovers.find((h) => h.to === leg.id);
      // every screen the receiving side meets is read for what was sent; the first that shows it is the arrival
      let met = false;
      const drive = async (action) => {
        const a = await driver.drive(action);
        if (inbound && !met && a?.screenshot && typeof a.text === 'string' && a.text.includes(inbound.reference)) {
          met = true;
          st.record(observed({ handover: inbound, side: 'arrived', text: a.text, frame: a.screenshot, screen: a.url ? new URL(a.url).pathname : undefined, record: a.title, root: st.dir, by: 'screen' }));
        }
        return a;
      };
      let said = {};
      try {
        said = (await visit({ leg, brief: leg.brief, drive, handovers: v.handovers.filter((h) => h.from === leg.id), inbound })) ?? {};
      } catch (e) {
        said = { refused: `the visit stopped: ${String(e?.message ?? e).slice(0, 160)}` };
      }
      await endLeg(st, ready, v, leg, driver, said, { met });
    }
  } finally {
    for (const d of drivers.values()) if (d.ready) await d.stop().catch(() => undefined);
  }
  return st.save();
}

// ───────────────────────────── command line ─────────────────────────────
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const one = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
  const out = (o, code = 0) => {
    process.stdout.write(JSON.stringify(o, null, 1) + '\n');
    process.exit(code);
  };
  let ready = null;
  try {
    ready = JSON.parse(fs.readFileSync(path.resolve(one('--plan') ?? ''), 'utf8'));
  } catch {
    out({ ok: false, error: 'usage: chain.mjs begin|end|finish|story|compare --plan <run>/scenario-ready.json [--variant <id>] [--leg <id>]' }, 2);
  }
  if (['begin', 'end', 'finish'].includes(args[0])) {
    const v = ready.variants.find((x) => x.id === (one('--variant') ?? ready.variants[0].id));
    if (!v) out({ ok: false, error: `no variant "${one('--variant')}"` }, 1);
    const st = openStory(ready, v.id);
    const file = path.join(v.runDir, 'drivers.json');
    const running = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const nextOf = (id) => {
      const rest = v.legs.slice(v.legs.findIndex((l) => l.id === id) + 1);
      const n = rest.find((l) => !heldBack(st, l));
      return n ? { leg: n.id, role: n.role } : null;
    };
    if (args[0] === 'finish') {
      for (const d of Object.values(running)) {
        await connectDriver(d).stop();
        // the driver this run started (its pid was kept): it does not end by itself after its stop
        try {
          if (Number.isInteger(d.pid)) process.kill(d.pid);
        } catch {
          /* already gone */
        }
      }
      fs.rmSync(file, { force: true });
      out({ ok: true, story: st.save() });
    }
    const leg = v.legs.find((l) => l.id === one('--leg'));
    if (!leg) out({ ok: false, error: `no leg "${one('--leg')}" in ${v.id}` }, 1);
    if (args[0] === 'begin') {
      const held = heldBack(st, leg);
      if (held) {
        if (leg.state === 'refused') st.record({ kind: 'leg_skipped', leg: leg.id, reason: held });
        out({ ok: false, started: false, why: held, next: nextOf(leg.id) }, 1);
      }
      if (!running[leg.role]) {
        const d = await startDetached(v.drivers[leg.role]);
        st.record({ kind: 'leg_started', leg: leg.id });
        if (!d.ready) {
          st.record({ kind: 'leg_ended', leg: leg.id, finished: 'could_not_tell', understood: 'not_checked', reason: `the browser did not start: ${d.error}` });
          out({ ok: false, started: false, why: `the browser did not start: ${d.error}`, next: nextOf(leg.id) }, 1);
        }
        running[leg.role] = { port: d.port, token: d.token, out: d.out, pid: d.pid };
        fs.writeFileSync(file, JSON.stringify(running), { mode: 0o600 });
      } else st.record({ kind: 'leg_started', leg: leg.id });
      const d = running[leg.role];
      out({ ok: true, started: true, leg: leg.id, brief: leg.brief, visitor: { port: d.port, token: d.token, screens: d.out, curl: `curl -s -H 'x-jc: ${d.token}' 127.0.0.1:${d.port}/do -d '<json>'` },
        say: 'Give a fresh job-check-visitor the brief and this command, nothing else. When it stops, run "end" for this leg.' });
    }
    if (!running[leg.role]) out({ ok: false, error: `the browser of ${leg.role} is not running: begin the leg first` }, 1);
    const ended = await endLeg(st, ready, v, leg, connectDriver(running[leg.role]), {
      ...(one('--understood') ? { understood: one('--understood') === 'yes' ? 'yes' : 'no' } : {}), ...(one('--difficulty') ? { difficulty: one('--difficulty') } : {}),
      ...(one('--refused') ? { refused: one('--refused') } : {}), by: one('--by') === 'simulation' ? 'simulation' : 'agent' });
    const story = st.save();
    out({ ok: true, leg: leg.id, finished: ended.finished, ...(ended.reason ? { reason: ended.reason } : {}),
      handovers: story.line.filter((x) => x.kind === 'handover' && (x.from === leg.id || x.to === leg.id)).map((h) => ({ id: h.id, to: h.toRole, answer: h.answer, seconds: h.seconds, ...(h.reason ? { reason: h.reason } : {}) })),
      next: nextOf(leg.id) ?? 'none: run "finish"' });
  }
  if (args[0] === 'story') out({ ok: true, story: openStory(ready, one('--variant') ?? ready.variants[0].id).save() });
  if (args[0] === 'compare') out({ ok: true, variants: compareStories(ready.variants.map((v) => openStory(ready, v.id).save())) });
  out({ ok: false, error: 'usage: chain.mjs begin|end|finish|story|compare --plan <run>/scenario-ready.json [--variant <id>] [--leg <id>]' }, 2);
}
