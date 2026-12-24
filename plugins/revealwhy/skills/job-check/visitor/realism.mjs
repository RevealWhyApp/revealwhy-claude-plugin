/**
 * job-check realism: the driver's hooks that make the blind visitor behave like a person by rule, not by prompt.
 *
 *   before(action)        when the walk's patience is spent, every further action is answered with the give-up and its
 *                         measured reason (only "look" and "stop" still go)
 *   after(action, answer) counts the action against the patience budget (patience.mjs), measures what the step asked
 *                         (seen.mjs loadOf), and replaces what the visitor is given with what a person can see: the visible
 *                         screen's words and its most prominent controls. A control that is off the screen is answered as
 *                         "not on the screen", with no hint that it exists further down.
 *   words()               the words in view on the visitor's screen now (all of them, not only the part given), for the
 *                         driver's done-when record: what is below the fold has not been seen by anyone
 *   finish(step)          the driver's record says the journey is done at this step: counting stops there
 *   logFields()           what the action log keeps for this step: load, candidates (the controls that competed, and the
 *                         one chosen), firstLook, seenOn, scrolledScreens, gaveUp
 *
 * The record of the walk is written to <out>/patience.json after every action, so it survives a killed driver.
 * JC_REALISM=off turns all of it off (the driver answers as before), for comparing.
 * JC_PATIENCE names the profile or changes its numbers (see patience.mjs).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EXPECTED_SETTLE_S, profileFor, patienceMeter, readsOn } from './patience.mjs';
import { SEEN_PROBE, COVERED_PROBE, shownTo, loadOf, candidatesOf } from './seen.mjs';

// how far everything on the page has been scrolled, as one number (the page and every panel that scrolls)
const SCROLL_SUM = () => {
  // down and across apart, each against its own side of the visible screen; a pan of the visible area inside a wider page
  // (a phone on a page wider than its screen) moves what is seen as a scroll does
  const vv = window.visualViewport;
  let down = Math.abs(scrollY) + (vv ? vv.offsetTop : 0);
  let across = Math.abs(scrollX) + (vv ? vv.offsetLeft : 0);
  let n = 0;
  for (const e of document.querySelectorAll('body *')) {
    if (e.scrollTop) down += Math.abs(e.scrollTop);
    if (e.scrollLeft) across += Math.abs(e.scrollLeft);
    if (++n > 20000) break;
  }
  return [down, across, (vv && vv.height) || innerHeight, (vv && vv.width) || innerWidth];
};
const COVER_NAME = { consent: 'a cookie banner', chat: 'a chat widget', other: 'something fixed on the screen' };
// what is in view, as one short key: a press that brings a new part of the same page into view is progress
const viewKey = (snap) => (snap ? crypto.createHash('sha1').update(`${snap.text}\n${snap.controls.map((c) => c.line).join('\n')}`).digest('hex').slice(0, 12) : undefined);
// The driver's "ms" runs until it has seen the screen stay the same: about 0.5 s of quiet network, 0.9 s of an unchanged
// screen and 1 s of its own checks after the screen is in fact ready. A person does not wait for those. An approximation:
// a fast page reads 0, a slow one reads its delay.
export const SETTLE_OVERHEAD_MS = 2500;
const SCROLL_KEY = /^(PageDown|PageUp|Home|End|Space|ArrowUp|ArrowDown)$/;
// keys a phone or a tablet does not have: a person there cannot jump to the end of a page
const NO_KEY = /^(PageDown|PageUp|Home|End)$/;
const resultOf = (out) => (out?.error ? 'error' : out?.covered ? 'covered' : out?.refused ? 'refused' : out?.stoppedByGuard ? 'stopped by our guard' : out?.stopped ? 'walk ended' : out?.notDone ? 'not done (timed out)' : 'done');

export function realism({ env = process.env, device = 'desktop', route = null, out: OUT }) {
  if (env.JC_REALISM === 'off') return { on: false, before: async () => null, after: async (_a, o) => o, words: async () => undefined, finish: () => undefined, logFields: () => ({}), record: () => null };
  const profile = profileFor({ device, route, asked: env.JC_PATIENCE });
  const meter = patienceMeter(profile);
  const file = path.join(OUT, 'patience.json');
  let snapshot = null; // the screen the visitor is looking at now
  let shot = null; // its picture
  let scrollBefore = null;
  let lastPoint = null; // where the previous press landed, in page pixels
  let fields = {};
  let started = false;
  // how much text a scroll brought into view: by how far below everything seen of this screen it went, so a page that repeats
  // its words is read like any other. A panel that scrolls by itself moves nothing of the page: there, by words not seen.
  const deepest = new Map(); // path → the lowest page pixel that has been in view
  const readWords = new Set();
  const newTextIn = (snap, p) => {
    if (!snap) return 0;
    const bottom = snap.scrollY + snap.vh;
    const before = deepest.get(p);
    deepest.set(p, Math.max(bottom, before ?? 0));
    let unseen = 0;
    for (const w of String(snap.text ?? '').toLowerCase().split(/\s+/)) if (w && !readWords.has(w)) {
      readWords.add(w);
      unseen += 1;
    }
    if (before === undefined || snapshot?.scrollY === snap.scrollY) return unseen;
    return Math.round(snap.words * Math.min(1, Math.max(0, bottom - before) / snap.vh));
  };
  const r1 = (x) => Math.round(x * 10) / 10;
  const save = () => {
    try {
      fs.writeFileSync(file, JSON.stringify({ schema: 'job-check-patience/1', device, ...meter.record() }, null, 1));
    } catch {
      /* the record is also in the stop answer */
    }
  };
  async function look(ctx) {
    const snap = await ctx.page.evaluate(SEEN_PROBE, null).catch(() => null);
    if (!snap) return null;
    // the product's own frames are on the screen too (their boxes shifted to the screen's coordinates)
    for (const f of (await ctx.frames?.().catch(() => [])) ?? []) {
      const el = await f.frameElement().catch(() => null);
      const b = el ? await el.boundingBox().catch(() => null) : null;
      const inner = b ? await f.evaluate(SEEN_PROBE, { x: b.x - (snap.panX ?? 0), y: b.y - (snap.panY ?? 0), vw: snap.vw, vh: snap.vh }).catch(() => null) : null;
      if (!inner) continue;
      snap.controls.push(...inner.controls);
      if (inner.text) {
        snap.text += ` ${inner.text}`;
        snap.words += inner.words;
      }
    }
    return snap;
  }
  return {
    on: true,
    profile,
    async before(a, ctx) {
      fields = {};
      const action = String(a?.action ?? '');
      if (!snapshot) snapshot = await look(ctx);
      let g = meter.gaveUp();
      // a person who has found the thing presses it: when the search was long but what the visitor now presses is on the
      // screen, the search ended by finding. The distance stays on record as the difficulty.
      if (g?.measure === 'screensSearching' && /^(click|type|select)$/.test(action) && snapshot) {
        const said = String(a.name ?? a.label ?? '').trim().toLowerCase();
        if (said && (snapshot.controls.some((c) => c.name.toLowerCase().includes(said)) || snapshot.text.toLowerCase().includes(said))) {
          meter.reached();
          g = null;
        }
      }
      if (g && !/^(look|stop)$/.test(action) && !a?.internal) {
        if (g.covered === undefined) {
          // what a fixed layer covered on the screen where the person left: they could not see it, the record can
          const covered = await ctx.page.evaluate(COVERED_PROBE).catch(() => []);
          const mask = ctx.mask ?? ((x) => x);
          meter.annotate({ covered: covered.map((c) => ({ control: mask(c.control), by: { kind: c.by.kind, words: mask(c.by.words) } })) });
          g = meter.gaveUp();
          save();
        }
        fields.gaveUp = g;
        const under = g.covered?.length ? ` ${g.covered.map((c) => `"${c.control}" was on that screen under ${COVER_NAME[c.by.kind] ?? COVER_NAME.other}${c.by.words ? ` ("${c.by.words.slice(0, 60)}")` : ''}`).join('; ')}: a person could not see it.` : '';
        return { refused: `${g.reason}.${under} The walk ends here: send {"action":"stop"} and report "not done", citing this answer as the step where you gave up.`, gaveUp: g };
      }
      if (device !== 'desktop' && action === 'key' && NO_KEY.test(String(a.key))) return { refused: `a ${device} has no ${a.key} key: scroll or swipe` };
      scrollBefore = await ctx.page.evaluate(SCROLL_SUM).catch(() => null);
      return null;
    },
    async after(a, out, ctx) {
      if (!out || typeof out !== 'object') return out;
      const action = String(a?.action ?? '');
      if (!started) {
        // the first screen is known before any action: the trail starts there
        meter.start({ fp: ctx.before?.fp, path: ctx.before?.path, view: viewKey(snapshot), names: snapshot?.controls.map((c) => c.name) });
        newTextIn(snapshot, ctx.before?.path);
        started = true;
      }
      if (out.gaveUp) return out; // our own answer from before()
      const result = resultOf(out);
      const viewed = out.step !== undefined;
      // screens scrolled by this action: measured, never assumed from the request
      let screens;
      if (/^(scroll|swipe)$/.test(action) || (action === 'key' && SCROLL_KEY.test(String(a.key)))) {
        const now = await ctx.page.evaluate(SCROLL_SUM).catch(() => null);
        // a move sideways costs the distance it went sideways, a move up or down the distance up or down
        const sideways = action !== 'key' && /^(left|right)$/.test(String(a.direction));
        if (scrollBefore && now && now[2] > 0 && now[3] > 0) screens = Math.round((sideways ? Math.abs(now[1] - scrollBefore[1]) / now[3] : Math.abs(now[0] - scrollBefore[0]) / now[2]) * 100) / 100;
        if (screens !== undefined) fields.scrolledScreens = screens;
      }
      // what this step asked, from the screen the visitor was looking at when choosing it
      if (viewed && snapshot && result !== 'refused') {
        const searched = meter.record().now.screensSearching;
        const t = action === 'click' ? ctx.pressTarget?.targetBox : null;
        const load = loadOf({ snapshot, device, target: t ? { name: a.name, box: t } : null, screensDown: ctx.pressDepth?.screensDown ?? null, previous: lastPoint, scrolled: searched });
        if (load.needed && shot && t.scrollY === (snapshot.layoutScrollY ?? snapshot.scrollY) && !snapshot.panX && !snapshot.panY) {
          // the picture the visitor saw holds the control at this box (for the attention check)
          load.needed.seenOn = shot;
          load.needed.box = { x: t.x, y: t.y, w: t.w, h: t.h };
        }
        if (load.needed) load.needed.name = ctx.mask ? ctx.mask(load.needed.name) : load.needed.name;
        fields.load = load;
        // a step that chose something: the controls that competed for that choice, and the one taken
        if (/^(click|type|select)$/.test(action)) {
          const cands = candidatesOf(snapshot, { device, target: t ? { box: t } : null, chosenName: a.name ?? a.label });
          if (cands.candidates.length) {
            const mask = ctx.mask ?? ((x) => x);
            fields.firstLook = cands.firstLook;
            fields.candidates = cands.candidates.map((c) => ({ ...c, name: mask(c.name) }));
            if (shot) fields.seenOn = shot;
          }
        }
        if (t) lastPoint = { x: t.x + t.w / 2, y: t.y + (t.scrollY ?? 0) + t.h / 2 };
      }
      // how long the person waited: the driver's "ms" minus what the driver itself adds after the screen is ready
      const felt = Math.max(0, (Number(out.ms) || 0) - SETTLE_OVERHEAD_MS);
      // what is in view after the action, taken before counting it: progress is what a person sees change
      const next = viewed ? await look(ctx) : null;
      // one clock: how long this press kept a person waiting, and how much of it is beyond what people expect. The log line,
      // the patience record and the result all carry these two numbers.
      const wait = viewed && /^(click|type|select|key|open|back)$/.test(action) && /^(done|not done \(timed out\))$/.test(result) ? { seconds: r1(felt / 1000), beyond: r1(Math.max(0, r1(felt / 1000) - EXPECTED_SETTLE_S)) } : null;
      if (wait) fields.waited = wait;
      const fresh = viewed ? newTextIn(next, ctx.now?.path) : 0;
      const reading = fields.scrolledScreens > 0 && readsOn(a?.why, fresh);
      if (reading) fields.reading = true;
      const pressed = action === 'click' && snapshot ? snapshot.controls.find((c) => c.name.toLowerCase() === String(a.name ?? '').trim().toLowerCase()) : null;
      meter.note({ view: viewKey(next), ...(a?.probe === true ? { probe: true } : {}), action, key: a?.key, result, screenChanged: viewed ? ctx.before?.fp !== ctx.now?.fp : false, fp: viewed ? ctx.now?.fp : undefined, path: viewed ? ctx.now?.path : undefined, screens, reading, ms: felt, ...(wait ? { wait, control: ctx.mask ? ctx.mask(String(pressed?.name ?? a.name ?? a.label ?? a.key ?? '')) || null : null } : {}), ...(pressed ? { control: pressed.name, menu: !!pressed.menu } : action === 'click' ? { control: String(a.name ?? '') } : {}), ...(action === 'click' && ctx.pressTarget?.targetKind === 'button' ? { button: true } : {}), names: next?.controls.map((c) => c.name), ...(viewed ? { from: ctx.before?.path, fromNames: snapshot?.controls.map((c) => c.name) } : {}), ...(action === 'wait' ? { waited: felt / 1000 } : {}) }, out.step);
      save();
      if (viewed) {
        snapshot = next;
        shot = out.screenshot ? path.basename(out.screenshot) : null;
        if (snapshot) {
          const s = shownTo(snapshot, { device });
          const mask = ctx.mask ?? ((x) => x);
          out.text = mask(s.text);
          out.controls = s.controls.map(mask);
          if (s.moreControls) out.moreControls = s.moreControls;
          else delete out.moreControls;
        }
      }
      // a control that is not on the screen is not there for a person: no word about what is further down
      if (!viewed && Array.isArray(out.controls) && snapshot) out.controls = shownTo(snapshot, { device }).controls.map(ctx.mask ?? ((x) => x));
      if (typeof out.refused === 'string') out.refused = out.refused.replace(/^"(.*)" is not on the screen now: scroll to it first$/s, 'nothing named "$1" on the screen');
      if (device !== 'desktop' && typeof out.refused === 'string') out.refused = out.refused.replace(/^(keys: .*), PageDown, PageUp, Home, End$/, '$1');
      if (out.stopped) out.patience = meter.record();
      return out;
    },
    // after an action: the screen `after` has just looked at. Before the first one (the driver's start): looked at now, more
    // than once if the page is still moving on. null: the screen could not be read.
    async words(ctx) {
      if (started) return snapshot?.text ?? null;
      for (let i = 0; i < 3; i++) {
        const snap = await look(ctx);
        if (snap) return snap.text;
        await new Promise((r) => setTimeout(r, 500));
      }
      return null;
    },
    finish(step) {
      if (meter.record().finishedAt !== undefined) return;
      meter.finish(step);
      save();
    },
    logFields: () => fields,
    record: () => meter.record(),
  };
}
