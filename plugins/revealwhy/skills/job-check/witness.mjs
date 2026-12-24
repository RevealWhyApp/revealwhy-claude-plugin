/**
 * What the driver records about a walk, so a verdict rests on a record and not on a report:
 *   - the journey's done-when words: whether each was on the screen at the start, and the first step it appeared at;
 *   - each screenshot: a picture of something (ok) or one flat colour / no picture (flat);
 *   - the build that was walked: a mark from the start page's entry scripts and version tag;
 *   - why a walk ended when neither the product nor the visitor ended it (one code).
 * Pure functions only: the driver calls them and writes the results to actions.jsonl and walk.json; connect.mjs reads
 * those files and refuses a verdict they do not support. Nothing here reads a model's words.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const WALK_SCHEMA = 'job-check-walk/1';
export const INTERRUPTIONS = ['site_unreachable', 'sign_in_failed', 'session_expired', 'our_guard', 'budget', 'build_changed'];

/** The plugin that made the check: its own manifest's name and version (two folders up from this file). */
export function pluginInfo() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.claude-plugin', 'plugin.json'), 'utf8'));
    return { name: String(m.name), version: String(m.version) };
  } catch {
    return { name: 'job-check', version: 'unknown' };
  }
}

// ───────────────────────────── done-when ─────────────────────────────

/** Words as a person compares them: case, runs of spaces and the kind of quote mark do not matter. */
const plain = (s) => String(s ?? '').normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();

/** JC_DONE_WHEN: a JSON list of the journey's done-when words. It reaches the driver by its environment, never the visitor. */
export function parseDoneWhen(value) {
  if (value === undefined || value === null || String(value).trim() === '') return { items: [] };
  let v;
  try {
    v = JSON.parse(String(value));
  } catch {
    v = null;
  }
  if (!Array.isArray(v) || !v.length || v.length > 10 || !v.every((x) => typeof x === 'string' && plain(x) && x.length <= 200)) return { error: 'JC_DONE_WHEN is a JSON list of 1 to 10 done-when texts, such as ["Task saved"]' };
  return { items: v.map((x) => x.replace(/\s+/g, ' ').trim()) };
}

/**
 * The record of the done-when words over one walk. see(step, text) is called once per action-log line with everything
 * that was on the screen at that line (the page's words, its own frames, messages that came and went).
 */
export function doneWhenWitness(items) {
  const want = (items ?? []).map(plain);
  const first = want.map(() => null);
  let start = null;
  return {
    items: [...(items ?? [])],
    see(step, text) {
      if (!want.length) return null;
      const hay = plain(text);
      const now = want.map((w) => hay.includes(w));
      if (start === null) start = now;
      now.forEach((on, i) => { if (on && first[i] === null) first[i] = step; });
      return now;
    },
    record() {
      if (!want.length) return null;
      return first.map((step, i) => (step === null ? null : { step, onScreenAtStart: !!start?.[i] }));
    },
  };
}

/**
 * Whether a walk's record supports "done" for a journey whose list holds `listed` done-when items.
 * It does only when the driver was given exactly those words and saw every one of them after a start that did not show it.
 */
export function doneWhenSupport(walk, listed) {
  const items = (listed ?? []).filter((x) => typeof x === 'string' && plain(x) && plain(x) !== 'none given');
  if (!items.length) return { ok: false, why: 'This journey has no done-when words, so nothing on the screen can show that it was done.' };
  if (!walk || !Array.isArray(walk.items) || !Array.isArray(walk.seen)) return { ok: false, why: 'There is no record of the done-when words for this walk: the driver was not given them (JC_DONE_WHEN), or another browser walked it.' };
  if (walk.items.length !== items.length || walk.items.some((w, i) => plain(w) !== plain(items[i]))) return { ok: false, why: 'The driver watched for words that are not the words of the journey in the list.' };
  const never = items.filter((_, i) => !walk.seen[i]);
  if (never.length) return { ok: false, why: `The done-when words never appeared on the screen: ${never.map((w) => `"${w}"`).join(', ')}.` };
  const stale = items.filter((_, i) => walk.seen[i].onScreenAtStart);
  if (stale.length) return { ok: false, why: `These done-when words were already on the screen at the start, so they show nothing: ${stale.map((w) => `"${w}"`).join(', ')}.` };
  return { ok: true, why: null };
}

// ───────────────────────────── the frame ─────────────────────────────

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Decodes an 8-bit, non-interlaced PNG (what Chromium writes) to its rows of samples. null: not a PNG we can read. */
function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 45 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  let at = 8;
  let head = null;
  const data = [];
  while (at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + len);
    if (body.length !== len) return null;
    if (type === 'IHDR') head = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] };
    else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  if (!head || !data.length || !head.width || !head.height) return null;
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[head.colour];
  if (head.depth !== 8 || !channels || head.interlace !== 0) return { unsupported: true };
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(data));
  } catch {
    return null;
  }
  const stride = head.width * channels;
  if (raw.length < head.height * (stride + 1)) return null;
  const out = Buffer.alloc(head.height * stride);
  for (let y = 0; y < head.height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[dst + x - channels] : 0;
      const b = y ? out[dst - stride + x] : 0;
      const c = y && x >= channels ? out[dst - stride + x - channels] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) return null;
      out[dst + x] = v & 0xff;
    }
  }
  return { ...head, channels, stride, pixels: out };
}

/**
 * Whether a screenshot shows anything: 'flat' when (nearly) every pixel has one colour, or when the bytes are no picture
 * at all; 'ok' otherwise. It decodes the pixels: a flat frame and a sparse real screen can compress to the same size.
 */
export function frameCheck(buf) {
  const img = decodePng(buf);
  if (!img) return 'flat';
  if (img.unsupported) return 'ok'; // a format this does not decode is never called flat
  const { width, height, channels, stride, pixels } = img;
  const colour = channels <= 2 ? 1 : 3;
  // the most common colour, from every 7th pixel
  const counts = new Map();
  for (let i = 0; i < width * height; i += 7) {
    const o = i * channels;
    const k = colour === 1 ? pixels[o] >> 2 : ((pixels[o] >> 2) << 12) | ((pixels[o + 1] >> 2) << 6) | (pixels[o + 2] >> 2);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const base = colour === 1 ? [(top << 2) + 2] : [((top >> 12) << 2) + 2, (((top >> 6) & 63) << 2) + 2, ((top & 63) << 2) + 2];
  // a caret or a stray border pixel is not content: under 0.01% of the screen (and at least 8 pixels) still reads flat
  const few = Math.max(8, Math.ceil(width * height * 0.0001));
  let other = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = y * stride + x * channels;
      for (let c = 0; c < colour; c++)
        if (Math.abs(pixels[o + c] - base[c]) > 6) {
          if (++other > few) return 'ok';
          break;
        }
    }
  return 'flat';
}

// ───────────────────────────── the build ─────────────────────────────

/**
 * The mark of a build, from its start page's HTML: the addresses of the scripts it loads and any version tag
 * (meta name version, build, revision, commit, release or app-version). The same build gives the same mark whatever
 * the order; a page with neither has no mark (null), and its checks are then uploads, not a release.
 */
export function buildMarkOf(html, base) {
  const text = String(html ?? '');
  const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined) ?? null;
  const scripts = [];
  for (const m of text.matchAll(/<script\b[^>]*>/gi)) {
    const src = attr(m[0], 'src');
    if (!src) continue;
    try {
      const u = new URL(src, base);
      scripts.push(`${u.origin === new URL(base).origin ? '' : u.origin}${u.pathname}${u.search}`);
    } catch {
      scripts.push(src);
    }
  }
  const versions = [];
  for (const m of text.matchAll(/<meta\b[^>]*>/gi)) {
    const name = String(attr(m[0], 'name') ?? '').toLowerCase();
    if (/^(app-)?(version|build|revision|commit|release)(-id|-sha)?$/.test(name)) versions.push(`${name}=${attr(m[0], 'content') ?? ''}`);
  }
  if (!scripts.length && !versions.length) return null;
  return crypto.createHash('sha256').update(JSON.stringify([[...new Set(scripts)].sort(), [...new Set(versions)].sort()])).digest('hex').slice(0, 16);
}

// ───────────────────────────── why a walk ended ─────────────────────────────

/**
 * One code for a walk that neither the product nor the visitor ended, from the driver's own facts; null otherwise.
 * The earliest cause wins: a site that is down explains a failed sign-in, and a changed build explains the rest.
 *   facts: { preflight: {start: {ok}}, endProbe: {ok}, build: {mark, markAtEnd}, signIn: {tried, failed},
 *            sessionLost, budget, guardStopNearEnd, stopAsked }
 */
export function classifyInterruption(f) {
  if (f?.preflight?.start && f.preflight.start.ok === false) return 'site_unreachable';
  if (f?.endProbe && f.endProbe.ok === false) return 'site_unreachable';
  if (f?.build?.mark && f.build.markAtEnd && f.build.mark !== f.build.markAtEnd) return 'build_changed';
  if (f?.signIn?.failed) return 'sign_in_failed';
  if (f?.sessionLost) return 'session_expired';
  if (f?.budget) return 'budget';
  if (f?.guardStopNearEnd || f?.stopAsked) return 'our_guard';
  return null;
}

// ───────────────────────────── why the visitor gave up ─────────────────────────────

/**
 * The one place that decides whether a not-done walk stands on one visit or waits for a second fresh visitor.
 * It returns the cause the driver RECORDED for the stop, or null. A recorded cause is a fact about the product and stands
 * on one walk:
 *   success_never_shown   the visitor stopped believing it was done; the done-when words never appeared
 *   covered_control       a press was covered, or the visitor gave up on a screen where a fixed layer covered a control
 *   server_answer         the product's server answered 400 or more to the walk's own request
 *   timed_out             a press did not happen in time
 *   press_changed_nothing the last press changed nothing on the screen
 * A give-up on patience alone (did not find, did not wait, lost patience) is the visitor's behaviour, not a fact about the
 * product: null, so a second visitor walks, and if the two come out differently that is "Works for some".
 * `stopLine` is the log line the walk stopped at; for a give-up that is the driver's refusal, and the causes are looked
 * for in the actions just before it.
 */
export function recordedCause(lines, stopLine, patience = null, facts = {}) {
  if (facts?.believedDone) return { cause: 'success_never_shown', step: Number.isInteger(stopLine) ? stopLine : null };
  if (!Number.isInteger(stopLine)) return null;
  const near = (lines ?? []).filter((l) => Number.isInteger(l.line) && l.line <= stopLine && l.line > stopLine - 3);
  const given = patience?.gaveUp?.measure ? patience.gaveUp : (lines ?? []).find((l) => l.gaveUp?.measure)?.gaveUp;
  if (given?.covered?.length) return { cause: 'covered_control', step: stopLine, control: String(given.covered[0].control ?? ''), by: given.covered[0].by?.kind ?? 'other' };
  const covered = near.findLast((l) => l.result === 'covered');
  if (covered) return { cause: 'covered_control', step: covered.line };
  for (const l of [...near].reverse()) {
    const status = (Array.isArray(l.serverSaid) ? l.serverSaid : []).map((x) => Number(/the server said (\d{3})\b/.exec(String(x))?.[1])).find((n) => n >= 400);
    if (status) return { cause: 'server_answer', step: l.line, status };
  }
  const slow = near.findLast((l) => l.result === 'not done (timed out)');
  if (slow) return { cause: 'timed_out', step: slow.line };
  // the action the walk stopped on: the stop line itself, or for a give-up the last action made before the driver's refusal
  const stop = near.find((l) => l.line === stopLine);
  const at = stop?.gaveUp ? (lines ?? []).filter((l) => Number.isInteger(l.line) && l.line < stopLine && !l.gaveUp && l.result !== 'refused').at(-1) : stop;
  if (at && at.result === 'done' && at.screenChanged === false && ['click', 'tap', 'press', 'key', 'select'].includes(at.action)) return { cause: 'press_changed_nothing', step: at.line };
  return null;
}

// ───────────────────────────── a finding's anchor ─────────────────────────────

/** A screen's path with record ids taken out: /projects/42/tasks/<uuid>/edit → /projects/:id/tasks/:id/edit. */
export function pathKey(address) {
  let p = String(address ?? '');
  try {
    p = new URL(p).pathname;
  } catch {
    p = p.replace(/[?#].*$/, '');
  }
  return p.split('/').map((x) => (/^(\d+|[0-9a-f-]{8,}|[A-Za-z0-9_-]{16,})$/.test(x) && /\d/.test(x) ? ':id' : x)).join('/').replace(/\/+$/, '');
}

/** A finding's anchor from the action-log line of its first evidence step: the kind, the screen the control was on, the control. */
export function anchorOf(kind, line) {
  if (!line) return null;
  const control = String(line.name ?? line.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { kind: String(kind), path: pathKey(line.pathBefore ?? line.screen ?? ''), control: control || null };
}

/** The device a measured viewport is (the server's rule: under 600 CSS pixels wide a phone, under 1024 a tablet). */
export function deviceOfViewport(v) {
  const w = Number(v?.width);
  if (!(w > 0)) return null;
  return w < 600 ? 'phone' : w < 1024 ? 'tablet' : 'computer';
}
