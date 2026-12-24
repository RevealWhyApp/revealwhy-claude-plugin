#!/usr/bin/env node
/**
 * job-check patience: how long a person keeps trying, as a budget the driver enforces and records. No model, no page:
 * this file only counts what the driver tells it.
 *
 * Four measures, each with two numbers. Up to `ease` the journey was easy. Past `ease` it was done with difficulty. At
 * `limit` a person gives up, and the driver ends the walk there with the measured reason.
 *   screensSearching  screens scrolled in search of one thing (since the last action that got somewhere); scrolling on to read
 *                     counts at READING_SHARE of its distance
 *   wrongDoors        screens entered and left again with nothing done there (whole walk): by going back, or by the next entry
 *                     of the same menu
 *   noProgress        actions in a row that changed nothing a person could see, or led to a screen or view already seen
 *   secondsWaited     seconds waited for one thing: waits asked for, and the part of a slow screen beyond 2 s
 *
 * Three named profiles: impatient, typical (the default), patient. A product names the one its users have, per product and
 * per role (the product's setting `visitorPatience`, or <repo>/.job-check/patience.json, or JC_PATIENCE). Every result says
 * which profile and which numbers were used. The numbers and their sources: patience-research.md in the fixers folder.
 *
 *   node patience.mjs --role "<role>" [--device phone|desktop|tablet] [--repo <folder>]
 * prints {"JC_PATIENCE": "<value for the driver>", "profile": {…}} from this repository's file, else the product's setting
 * as it came with the journey list, else the default.
 */
import fs from 'node:fs';
import path from 'node:path';

export const MEASURES = ['screensSearching', 'wrongDoors', 'noProgress', 'secondsWaited'];
// Where each number comes from, and which ones rest on no published figure, is in
// docs/handoff/pilot/fixers-2026-12-21/patience-research.md. The product's setting names one of these per product and per role.
export const PROFILES = {
  impatient: {
    screensSearching: { ease: 0.5, limit: 1.5 },
    wrongDoors: { ease: 0, limit: 2 },
    noProgress: { ease: 1, limit: 3 },
    secondsWaited: { ease: 1, limit: 3 },
  },
  typical: {
    screensSearching: { ease: 1, limit: 3 },
    wrongDoors: { ease: 1, limit: 3 },
    noProgress: { ease: 2, limit: 5 },
    secondsWaited: { ease: 3, limit: 10 },
  },
  patient: {
    screensSearching: { ease: 2, limit: 6 },
    wrongDoors: { ease: 2, limit: 5 },
    noProgress: { ease: 3, limit: 8 },
    secondsWaited: { ease: 8, limit: 30 },
  },
};
export const DEFAULT_PROFILE = 'typical';
/** A person who asked the product's assistant a question expects to wait for the answer (an assumption, see the research note). */
export const ASSISTANT_WAIT = { ease: 30, limit: 120 };
/** A screen that settles within this many seconds is not "waiting" to a person (about 2 s: Nah 2004; Krishnan and Sitaraman 2012). */
export const EXPECTED_SETTLE_S = 2;

/** What a screen scrolled while reading costs, against one scrolled looking for a control (an assumption, see the research note). */
export const READING_SHARE = 0.25;
/** Words of text not yet seen on this screen that a scroll must bring into view to be reading (a line or two). */
const READING_WORDS = 20;
/**
 * Whether a scroll is reading on: the visitor's own reason says it reads, and says nothing of looking for something, and the
 * scroll brought text into view that had not been in view on this screen. The reason alone proves nothing.
 */
export function readsOn(why, newWords) {
  const s = String(why ?? '');
  return newWords >= READING_WORDS && /\b(read|reading|rest of (the|this) (text|page|article|handbook|guide|document)|next (section|paragraph|part|chapter))\b/i.test(s) && !/\b(look(ing)? for|find(ing)?|search(ing)?|locate|where|button|link|control|menu)\b/i.test(s);
}

const DEVICE_WORDS = { phone: 'phone', tablet: 'tablet', desktop: 'computer', computer: 'computer' };

/**
 * The profile for a walk. `asked` is a profile name, or JSON {"profile": name, "<measure>": {"ease": n, "limit": n}}.
 * Anything unreadable falls back to the typical profile and says so in `note`: patience is never switched off by a typo.
 */
export function profileFor({ device = 'desktop', route = null, asked = '' } = {}) {
  let name = DEFAULT_PROFILE;
  let over = {};
  let note;
  const s = String(asked ?? '').trim();
  if (s.startsWith('{')) {
    try {
      over = JSON.parse(s) ?? {};
    } catch {
      over = {};
      note = 'JC_PATIENCE was not read (not JSON): the typical profile is used';
    }
    if (typeof over.profile === 'string') {
      if (PROFILES[over.profile]) name = over.profile;
      else note = `the patience profile "${over.profile.slice(0, 40)}" is not known: the typical profile is used`;
    }
  } else if (s) {
    if (PROFILES[s]) name = s;
    else note = `the patience profile "${s.slice(0, 40)}" is not known: the typical profile is used`;
  }
  const base = { ...PROFILES[name], ...(route === 'assistant' ? { secondsWaited: ASSISTANT_WAIT } : {}) };
  const out = { name, label: `${name === 'typical' ? 'a typical' : name === 'impatient' ? 'an impatient' : 'a patient'} visitor on a ${DEVICE_WORDS[device] ?? 'computer'}` };
  let changed = false;
  for (const m of MEASURES) {
    const o = over[m] && typeof over[m] === 'object' ? over[m] : {};
    const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
    const limit = Math.max(num(o.limit, base[m].limit), 0.1);
    const ease = Math.min(num(o.ease, base[m].ease), limit);
    if (limit !== base[m].limit || ease !== base[m].ease) changed = true;
    out[m] = { ease, limit };
  }
  if (changed) out.changed = true;
  if (note) out.note = note;
  return out;
}

const round2 = (x) => Math.round(x * 100) / 100;
const round1 = (x) => Math.round(x * 10) / 10;
const WORDS = {
  screensSearching: (v) => `scrolled ${round1(v)} screens looking for one thing`,
  wrongDoors: (v) => `opened ${v} ${v === 1 ? 'screen that was' : 'screens that were'} not the way and came back`,
  noProgress: (v) => `made ${v} ${v === 1 ? 'action' : 'actions in a row'} that changed nothing`,
  secondsWaited: (v) => `waited ${round1(v)} seconds longer than people expect for one thing`,
};
/** The measured sentence for one measure's value ("scrolled 4.2 screens looking for one thing"). */
export const patienceWords = (measure, value) => (WORDS[measure] ? WORDS[measure](value) : '');

/** Why a person left, in the owner's three words: did not find it, did not wait, lost patience. */
export const KIND = { screensSearching: 'did_not_find', wrongDoors: 'did_not_find', secondsWaited: 'did_not_wait', noProgress: 'lost_patience' };
const NEUTRAL_KEYS = /^(Tab|Shift\+Tab|ArrowLeft|ArrowRight|ArrowUp|ArrowDown)$/;
/** Buttons that leave a screen instead of sending it on. */
const LEAVES = /\b(cancel|back|close|dismiss|discard|exit|leave|skip)\b/i;
const OURS = /^(refused|stopped by our guard|walk ended)$/;

/**
 * Counts one walk. `note(event, step)` after every action:
 *   { action, key?, result, screenChanged, fp, path, screens? (scrolled, in screens), waited? (seconds), ms? }
 * `result` is the action log's word. A step our own guard refused is ours, never the person's patience: it is not counted.
 */
export function patienceMeter(profile) {
  const zero = () => ({ screensSearching: 0, wrongDoors: 0, noProgress: 0, secondsWaited: 0 });
  const now = zero();
  const most = zero();
  const total = zero();
  const seen = new Set();
  const views = new Set(); // what was in view after each action: progress is what a person sees change
  const trail = []; // { path, did }: the screens the visitor is inside, outermost first
  let gaveUp = null;
  let screensRead = 0;
  const waits = []; // the presses that kept the person waiting longer than expected: the same numbers as in the action log
  let finishedAt = null; // the step at which the driver saw the journey done: nothing after it is the journey
  const add = (m, v) => {
    now[m] = round2(now[m] + v);
    total[m] = round2(total[m] + v);
    most[m] = Math.max(most[m], now[m]);
  };
  // where the visitor stands, when it got there without a step of its own that counts (our sign-in, a probe, a page that
  // moved on by itself): the trail follows, and nothing is counted
  const stand = (p, names) => {
    if (p === undefined) return;
    const at = trail.findLastIndex((t) => t.path === p);
    if (at < 0) trail.push({ path: p, did: false, names: new Set(names ?? []) });
    else {
      trail.length = at + 1;
      for (const n of names ?? []) trail[at].names.add(n);
    }
  };
  const progress = () => {
    now.screensSearching = 0;
    now.noProgress = 0;
    now.secondsWaited = 0;
  };
  const check = (step) => {
    if (gaveUp) return;
    for (const m of MEASURES) {
      const v = m === 'wrongDoors' ? total[m] : now[m];
      if (v >= profile[m].limit) {
        gaveUp = { measure: m, kind: KIND[m], value: v, limit: profile[m].limit, step, reason: `${profile.label} would have given up here: ${WORDS[m](v)} (limit ${profile[m].limit})` };
        return;
      }
    }
  };
  return {
    /** The first screen of the walk: it is known, and it is where the trail starts. */
    start({ fp, path: p, view, names } = {}) {
      if (fp) seen.add(fp);
      if (view) views.add(view);
      if (p !== undefined && !trail.length) trail.push({ path: p, did: false, names: new Set(names ?? []) });
    },
    note(e, step) {
      const action = String(e?.action ?? '');
      const result = String(e?.result ?? 'done');
      // the method's own probes (an invalid value on purpose, a page reopened to see whether it saved) are not a person's
      // behaviour, and what happens after the journey is done is not the journey: neither spends patience
      if (e?.probe || finishedAt !== null) return stand(e?.path, e?.names);
      if (gaveUp || OURS.test(result) || /^(look|start|stop|signin|signup|keep|cleanup)$/.test(action)) return stand(e.path, e.names);
      stand(e.from, e.fromNames);
      const ok = result === 'done';
      // seconds: a wait is waited in full; any other step only beyond what a person expects a screen to take
      const waited = action === 'wait' ? Number(e.waited ?? (e.ms ?? 0) / 1000) : e.wait ? Number(e.wait.beyond) || 0 : Math.max(0, (Number(e.ms) || 0) / 1000 - EXPECTED_SETTLE_S);
      if (waited > 0) add('secondsWaited', waited);
      if (waited > 0 && e.wait) waits.push({ step, control: e.control ?? null, ...e.wait });
      const newView = !!e.view && !views.has(e.view);
      if (e.view) views.add(e.view);
      const isScroll = /^(scroll|swipe)$/.test(action) || (action === 'key' && /^(PageDown|PageUp|Home|End)$/.test(String(e.key)) && e.screens !== undefined) || (action === 'key' && /^(Space|ArrowUp|ArrowDown)$/.test(String(e.key)) && e.screens > 0);
      // the trail: a screen entered and left again with nothing done there is a wrong door
      if (ok && e.path !== undefined && !isScroll) {
        const top = trail.at(-1);
        const names = new Set(e.names ?? []);
        if (!top) trail.push({ path: e.path, did: false, names });
        else if (e.path !== top.path) {
          // a button of the screen that sends it on (or Enter) is something done there: a refused form that comes back
          // under another address is not a door left again. Cancel, Back and the like leave the screen
          if ((action === 'key' && e.key === 'Enter') || (action === 'click' && e.button && !e.menu && !LEAVES.test(String(e.control ?? '')))) top.did = true;
          const at = trail.findLastIndex((t) => t.path === e.path);
          if (at >= 0) {
            // returned to a screen already passed, by Back, a link or its address: what was opened last was not the way
            if (!top.did) add('wrongDoors', 1);
            trail.length = at + 1;
          } else {
            // the next entry of a menu that was already on the screen before this one: this screen was not the way
            const back = trail.at(-2);
            if (back && !top.did && e.menu && e.control && back.names.has(e.control)) {
              add('wrongDoors', 1);
              trail.pop();
            }
            trail.push({ path: e.path, did: false, names });
          }
        }
      }
      if (isScroll) {
        const s = Math.abs(Number(e.screens) || 0);
        if (s < 0.05) add('noProgress', 1); // nothing moved
        else if (e.reading) {
          screensRead = round2(screensRead + s);
          add('screensSearching', s * READING_SHARE);
        } else add('screensSearching', s);
        // what is seen while scrolling a screen is on that screen too
        for (const n of e.names ?? []) trail.at(-1)?.names.add(n);
      } else if (action === 'wait') {
        if (e.screenChanged && e.fp && !seen.has(e.fp)) progress(); // what was waited for came
      } else if (/^(type|select)$/.test(action) && ok) {
        if (trail.length) trail.at(-1).did = true;
        progress();
      } else if (action === 'key' && NEUTRAL_KEYS.test(String(e.key))) {
        // moving the focus is neither progress nor a failed try
      } else if (ok && ((e.screenChanged && e.fp && !seen.has(e.fp)) || newView)) progress(); // a new screen, or a new part of this one in view
      else add('noProgress', 1); // nothing a person could see changed, a screen seen before, a covered press, a press that timed out
      if (e.fp) seen.add(e.fp);
      check(step);
    },
    /** The driver saw the done-when words at this step: the journey is over, and counting stops. */
    finish(step) {
      if (finishedAt === null) finishedAt = step ?? 0;
    },
    /** The thing looked for is on the screen and the visitor is pressing it: the search ended by finding, not by leaving. */
    reached() {
      if (gaveUp?.measure === 'screensSearching') gaveUp = null;
    },
    /** More of what was measured at the give-up (what a banner covered on that screen). */
    annotate(more) {
      if (gaveUp) Object.assign(gaveUp, more);
    },
    gaveUp: () => gaveUp,
    record() {
      const over = [];
      for (const m of MEASURES) {
        const v = m === 'wrongDoors' ? total[m] : most[m];
        if (v > profile[m].ease) over.push({ measure: m, value: v, ease: profile[m].ease, reason: `${WORDS[m](v)} (easy up to ${profile[m].ease})` });
      }
      return { profile, now: { ...now }, most: { ...most }, total: { ...total }, screensRead, waits: [...waits], over, gaveUp, ...(finishedAt !== null ? { finishedAt } : {}) };
    },
  };
}

/**
 * The verdict word a walk's patience record allows (the visitor's own word in, SKILL.md's words out).
 *   done, past ease                → done with a struggle, with the measured reason
 *   anything but done, gave up     → not done, with the measured reason (never "skipped (budget)": it was a person's
 *                                    give-up, not our budget), unless our own guard stopped the walk (`ours`)
 * A walk without a record (an older driver, patience off) is left as it was.
 */
export function settleVerdict(word, record, { ours = false } = {}) {
  if (!record) return { verdict: word };
  const done = word === 'done' || word === 'done with a struggle';
  if (record.gaveUp) {
    if (done) return { verdict: 'done with a struggle', why: record.gaveUp.reason };
    if (word === 'reached the send step' || ours) return { verdict: word };
    return { verdict: 'not done', why: record.gaveUp.reason };
  }
  if (word === 'done' && record.over?.length) return { verdict: 'done with a struggle', why: `Done, with difficulty: ${record.over.map((o) => o.reason).join('; ')}.` };
  return { verdict: word };
}

/**
 * The owner's choice for a role. Two places hold it, in the same shape {"default": …, "roles"?: {"<role>": …}}:
 *   <repo>/.job-check/patience.json   this repository's own (a name, or numbers of its own); it wins where it says something
 *   <repo>/.job-check/jobs.json       the product's setting `visitorPatience`, pulled with its journey list (names only)
 * A choice for the role comes before a default. A role is named by its id, or by its words in the list.
 */
export function patienceForRole({ repo = process.cwd(), role = '', device = 'desktop', route = null } = {}) {
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(repo, '.job-check', name), 'utf8'));
    } catch {
      return null;
    }
  };
  const list = read('jobs.json');
  const low = (v) => String(v ?? '').trim().toLowerCase();
  const names = new Set([low(role)]);
  for (const r of Array.isArray(list?.roles) ? list.roles : []) if (names.has(low(r?.id)) || names.has(low(r?.who))) names.add(low(r.id)).add(low(r.who));
  names.delete('');
  const own = (setting) => {
    const roles = setting?.roles && typeof setting.roles === 'object' ? setting.roles : {};
    const key = Object.keys(roles).find((k) => names.has(low(k)));
    return key === undefined ? undefined : roles[key];
  };
  const here = read('patience.json');
  const product = list?.visitorPatience;
  const pick = own(here) ?? own(product) ?? here?.default ?? product?.default;
  const asked = pick === undefined || pick === null ? '' : typeof pick === 'string' ? pick : JSON.stringify(pick);
  return { JC_PATIENCE: asked, profile: profileFor({ device, route, asked }) };
}

const realOf = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
if (process.argv[1] && realOf(process.argv[1]) === realOf(new URL(import.meta.url).pathname)) {
  const a = process.argv.slice(2);
  const one = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  console.log(JSON.stringify(patienceForRole({ repo: path.resolve(one('--repo') ?? process.cwd()), role: one('--role') ?? '', device: one('--device') ?? 'desktop', route: one('--route') ?? null })));
}
