/**
 * job-check realism, in the result: what the driver measured about a walk (visitor/realism.mjs), brought into
 * job-check-result/2 by connect.mjs through four small calls. Every field is optional: a walk from a driver without them
 * is left exactly as it was.
 *
 *   withPatience(route, dir, lines)  the route's verdict as its patience record allows (patience.mjs settleVerdict), with
 *                                    the record, the measured reason, and the way this visitor took
 *   stepRealism(dir, line)           { load, candidates, attention } of one step
 *   evidenceRealism(line)            { load, measured } for a finding's evidence step: the numbers and one sentence
 */
import fs from 'node:fs';
import path from 'node:path';
import { EXPECTED_SETTLE_S, settleVerdict } from './patience.mjs';
import { loadWords } from './seen.mjs';

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
/** A screen's path with record ids taken out, so two visitors on the same screen have the same key. */
export const pathKey = (address) => {
  let p = String(address ?? '');
  try {
    p = new URL(p).pathname;
  } catch {
    p = p.replace(/[?#].*$/, '');
  }
  return p.split('/').map((x) => (/^(\d+|[0-9a-f-]{8,}|[A-Za-z0-9_-]{16,})$/.test(x) && /\d/.test(x) ? ':id' : x)).join('/').replace(/\/+$/, '') || '/';
};
/** A walk's folder inside the run folder, or null (a walk outside it is connect.mjs's problem to report). */
export const walkDir = (run, w) => {
  const d = path.resolve(run, String(w ?? ''));
  return d.startsWith(path.resolve(run) + path.sep) ? d : null;
};
const patienceOf = (dir) => {
  const p = dir ? readJson(path.join(dir, 'patience.json')) : null;
  return p?.schema === 'job-check-patience/1' && p.profile ? p : null;
};
/**
 * The way this visitor took: each action that was made, in order, with the screen it was made on and the control. Kept so
 * the way can be stored as a variant of the journey and two visitors' ways compared up to the step where they parted.
 */
export function wayOf(lines) {
  return (lines ?? [])
    .filter((l) => /^(click|type|select|open|back|key)$/.test(String(l.action)) && l.result === 'done' && !(l.action === 'key' && !/^(Enter|Space)$/.test(String(l.key))))
    .map((l) => ({ step: l.line, path: pathKey(l.pathBefore ?? l.screen), verb: l.action, control: l.name ?? l.label ?? (l.action === 'open' ? pathKey(l.url) : null) }));
}

export function withPatience(route, dir, lines) {
  const rec = patienceOf(dir);
  if (!rec) return route;
  const ours = (lines ?? []).some((l) => l.result === 'stopped by our guard');
  const s = settleVerdict(route.verdict, rec, { ours });
  const out = { ...route, verdict: s.verdict, patience: { profile: rec.profile, most: rec.most, total: rec.total, over: rec.over ?? [], gaveUp: rec.gaveUp ?? null }, way: wayOf(lines) };
  // what a fixed layer covered on the screen where the visitor left: the person could not see it, the finding should name it
  const under = rec.gaveUp?.covered?.length ? rec.gaveUp.covered.map((c) => `"${c.control}" was on that screen, covered by ${c.by.kind === 'consent' ? 'a cookie banner' : c.by.kind === 'chat' ? 'a chat widget' : 'something fixed on the screen'}${c.by.words ? ` ("${String(c.by.words).slice(0, 60)}")` : ''}`).join('; ') + '.' : '';
  if (s.why) out.why = [s.why.replace(/\.$/, '') + '.', s.verdict === 'not done' ? under : '', String(route.why ?? '').trim()].filter(Boolean).join(' ');
  if (s.verdict === 'done with a struggle' && rec.over?.length) out.struggle = [...(route.struggle ?? []), ...rec.over.map((o) => `Measured: ${o.reason}`)];
  if (rec.gaveUp && s.verdict === 'not done') {
    // the step where the driver ended the walk is where this visitor gave up
    const at = (lines ?? []).find((l) => l.gaveUp)?.line ?? rec.gaveUp.step;
    if (!route.lostAt && Number.isInteger(at)) out.lostAt = { line: at, control: null };
    if (!(route.cite ?? []).length && Number.isInteger(at)) out.cite = [at];
  }
  return out;
}

/**
 * A done the visitor claimed and the driver's record does not support. When the walk ended by the visitor (stopped through
 * the driver, no interruption of ours) and the driver was watching for the done-when words and never saw them, the person
 * failed like a user: they believed it was done and the product never showed it. That is not done, at the step where the
 * walk stopped. Anything else (no record, an interruption, words already there at the start) stays ours to doubt: null.
 */
export function believedDone(rec, code, lines, claimed) {
  if (!rec || code || rec.ended !== true || rec.interruption) return null;
  const seen = rec.doneWhen?.seen;
  if (!Array.isArray(seen) || !seen.length || !seen.some((e) => !e) || seen.some((e) => e && e.onScreenAtStart)) return null;
  const last = (lines ?? []).filter((l) => l.step !== undefined && l.screenshot && !['start', 'stop'].includes(l.action)).at(-1);
  return { why: 'The visitor believed it was done; the success was never shown.', step: last?.line ?? null, claimed };
}

/**
 * How long one press kept a person waiting, as the driver wrote it on the log line (`waited`: { seconds, beyond }, the
 * same numbers as in patience.json). null when nothing was recorded, or when it is no longer than people expect.
 */
export function slowStep(line) {
  const w = line?.waited;
  if (!(Number(w?.beyond) > 0)) return null;
  const what = line.name ?? line.label ?? line.key;
  return { ...w, measured: `A person waited ${Number(w.seconds).toFixed(1)} s after ${what ? `"${String(what).slice(0, 80)}"` : `the ${line.action}`}, ${Number(w.beyond).toFixed(1)} s longer than the ${EXPECTED_SETTLE_S} s people expect.` };
}

const attentionCache = new Map();
const attentionOf = (dir) => {
  if (!dir) return null;
  if (!attentionCache.has(dir)) attentionCache.set(dir, readJson(path.join(dir, 'attention.json')));
  return attentionCache.get(dir);
};
const slimLoad = (load) => {
  if (!load?.needed) return load;
  const { box, seenOn, ...needed } = load.needed;
  return { ...load, needed };
};
export function stepRealism(dir, line) {
  const out = {};
  if (line?.load) out.load = slimLoad(line.load);
  if (Array.isArray(line?.candidates) && line.candidates.length) {
    out.candidates = line.candidates;
    if (line.firstLook) out.firstLook = line.firstLook;
  }
  const a = attentionOf(dir);
  const hit = Array.isArray(a?.screens) ? a.screens.find((s) => s.line === line?.line) : null;
  if (hit) {
    out.attention = { firstLook: hit.firstLook ?? null, ...(hit.needed ?? {}), ...(hit.share ? { share: hit.share } : {}), model: `${a.model?.id ?? a.provider} ${a.model?.version ?? ''}`.trim(), validation: a.model?.validation ?? 'unknown' };
  }
  return out;
}
export function evidenceRealism(line) {
  if (!line?.load) return {};
  const measured = loadWords(line.load);
  return { load: slimLoad(line.load), ...(measured ? { measured } : {}) };
}
