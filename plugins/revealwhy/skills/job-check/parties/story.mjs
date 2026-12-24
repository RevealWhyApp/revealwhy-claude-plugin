/**
 * The chain as one story (journey-story/1): one scenario variant, walked once. Its legs in order, and between them
 * each handover with both sides kept together: what left (the sender's screen, the reference, the time), what arrived
 * (the receiver's mailbox or screen, the same reference or its absence, the time), what differed, and which of
 * arrived / finished / understood failed.
 *
 * The driver's own answers are the witnesses. `observed` is given the screen text and the frame the driver returned,
 * keeps whether the reference was on that screen and the frame's hash, and drops the text. Nothing a visitor wrote
 * decides `arrived`. A handover that did not arrive is a result ("lost in the handover"), found by running the
 * receiving side; Could not tell is only for a side we had no way to look at, and it says why.
 *
 * Field names are the contract in docs/handoff/pilot/fixers-2026-12-21/README.md.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const STORY_SCHEMA = 'journey-story/1';
const sha = (v) => createHash('sha256').update(v).digest('hex');

/** A name or a value as it may be kept: no address, no reference, no long number, no link's query; at most 80 characters. */
export function masked(value, reference) {
  let v = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (reference) v = v.split(reference).join('[reference]');
  return v.replace(/[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g, '[address]').replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1').replace(/\d{6,}/g, '[number]').slice(0, 80);
}

/**
 * One look at one side of a handover. The text and the reference are compared here and never kept.
 * `record`: the name of the record this side showed (the page's title, a row's name). `fields`: {name: value} read on
 * this side, to be compared with the other side. Both are kept masked; a field's exact value is kept only as a hash.
 */
export function observed({ handover, side, text, frame, at, screen, root, by, record, fields }) {
  if (!handover?.id || !handover.reference) throw Error('A planned handover with its reference is required');
  if (!['left', 'arrived'].includes(side)) throw Error('side is left or arrived');
  let kept = null;
  if (frame) {
    let bytes = null;
    try {
      bytes = fs.readFileSync(frame);
    } catch {
      bytes = null;
    }
    if (!bytes?.length) throw Error('The frame is missing or empty: ' + path.basename(String(frame)));
    kept = { file: root ? path.relative(root, frame) : path.basename(frame), sha256: sha(bytes).slice(0, 16) };
  }
  return {
    kind: side, handover: handover.id, at: at ?? new Date().toISOString(), frame: kept,
    sawReference: typeof text === 'string' && text.includes(handover.reference),
    ...(side === 'arrived' ? { by: by === 'mailbox' ? 'mailbox' : 'screen' } : {}),
    ...(typeof screen === 'string' ? { screen: screen.split(/[?#]/)[0].slice(0, 120) } : {}),
    ...(typeof record === 'string' && masked(record, handover.reference) ? { record: masked(record, handover.reference) } : {}),
    ...(fields && typeof fields === 'object' && Object.keys(fields).length
      ? { fields: Object.fromEntries(Object.entries(fields).slice(0, 20).map(([k, v]) => [masked(k).slice(0, 40), v == null || v === '' ? null : { shown: masked(v, handover.reference), sha256: sha(String(v)).slice(0, 12) }])) }
      : {}),
  };
}

const WORST = ['Blocked', 'Works for some', 'Could not tell', 'Not checked', 'With difficulty', 'Done'];
const LEG_STATE = { yes: 'Done', no: 'Blocked', could_not_tell: 'Could not tell' };
const tri = (v) => (v === 'yes' ? true : v === 'no' ? false : null);
const roll = (values) => (!values.length ? 'not_checked' : values.every((v) => v === true) ? 'yes' : values.some((v) => v === false) ? 'no' : values.some((v) => v === 'could_not_tell') ? 'could_not_tell' : 'not_checked');
const side = (e) => (e ? { at: e.at, frame: e.frame, screen: e.screen ?? null, sawReference: e.sawReference, ...(e.by ? { by: e.by } : {}), ...(e.record ? { record: e.record } : {}) } : null);
/** What each side showed for the same named field: { name, sent, received, same }. `same` compares the exact values. */
const fieldsOf = (sentEvent, receivedEvent) => {
  const a = sentEvent?.fields ?? {}, b = receivedEvent?.fields ?? {};
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((name) => ({
    name, sent: a[name]?.shown ?? null, received: b[name]?.shown ?? null,
    same: a[name] && b[name] ? a[name].sha256 === b[name].sha256 : null,
  }));
};

/** The story of one variant from its plan and the recorded events. Pure: the same events give the same story. */
export function storyOf(plan, events = []) {
  const legs = plan.legs ?? [], handovers = plan.handovers ?? [];
  const inbound = new Map(handovers.map((h) => [h.to, h]));
  const of = (kind, key, id) => events.filter((e) => e.kind === kind && e[key] === id);
  const ended = (id) => of('leg_ended', 'leg', id).at(-1);
  const line = [];
  const stateOf = new Map();
  for (const leg of legs) {
    const h = inbound.get(leg.id);
    const end = ended(leg.id), started = of('leg_started', 'leg', leg.id).at(-1), skipped = of('leg_skipped', 'leg', leg.id).at(-1);
    let lost = false;
    if (h) {
      const lefts = of('left', 'handover', h.id), looks = of('arrived', 'handover', h.id), un = of('unproven', 'handover', h.id).at(-1);
      const sent = lefts.find((e) => e.sawReference && e.frame) ?? null;
      const seen = looks.find((e) => e.sawReference && e.frame) ?? null;
      const seconds = sent && seen ? Math.round((Date.parse(seen.at) - Date.parse(sent.at)) / 1000) : null;
      const absent = looks.filter((e) => !e.sawReference && e.frame);
      // nothing there after the time it may take, in the mailbox; or the receiver did its whole part and never met it
      const pastDeadline = sent ? absent.find((e) => Date.parse(e.at) - Date.parse(sent.at) >= h.withinSeconds * 1000) : null;
      let answer = 'not_checked', reason, differed = null;
      if (lefts.length || looks.length || un || started) {
        if (seen && seconds !== null && seconds > h.withinSeconds) [answer, differed, reason] = ['went_wrong', 'late', `it arrived after ${seconds} s, later than the ${h.withinSeconds} s it may take`];
        else if (seen) answer = 'arrived';
        else if (!sent) [answer, differed, reason] = ['could_not_tell', lefts.length ? 'not_sent' : null, un?.reason ?? (lefts.length ? "the sender's screen did not show the reference, so nothing shows it left" : "no look at the sender's screen was recorded")];
        else if (pastDeadline) [answer, differed, reason] = ['went_wrong', 'absent', `it left, and was not in the receiving ${pastDeadline.by === 'mailbox' ? 'mailbox' : 'screens'} after ${h.withinSeconds} s`];
        else if (un) [answer, reason] = ['could_not_tell', String(un.reason ?? 'not proven').slice(0, 200)];
        else if (end && absent.length) [answer, differed, reason] = ['went_wrong', 'absent', `it left, and ${h.toRole} did their part without ever meeting it`];
        else [answer, reason] = ['could_not_tell', looks.length ? `not seen yet, and the ${h.withinSeconds} s it may take had not passed` : 'no look at the receiving side was recorded'];
      }
      lost = answer === 'went_wrong';
      const arrived = answer === 'arrived' ? true : differed === 'absent' ? false : differed === 'late' ? true : null;
      const finished = tri(end?.finished), understood = tri(end?.understood);
      line.push({
        kind: 'handover', id: h.id, from: h.from, to: h.to, fromRole: h.fromRole, toRole: h.toRole, gives: h.gives, channel: h.channel,
        withinSeconds: h.withinSeconds, reference: { sha256: sha(h.reference).slice(0, 12) },
        sent: side(sent ?? lefts.at(-1)), received: side(seen ?? pastDeadline ?? absent.at(-1)), seconds, differed,
        ...(fieldsOf(sent ?? lefts.at(-1), seen ?? pastDeadline ?? absent.at(-1)).length ? { fields: fieldsOf(sent ?? lefts.at(-1), seen ?? pastDeadline ?? absent.at(-1)) } : {}),
        arrived, finished, understood,
        failed: lost ? 'arrived' : arrived !== true ? null : finished === false ? 'finished' : understood === false ? 'understood' : null,
        answer, ...(reason ? { reason } : {}),
      });
    }
    let state = 'Not checked', reason;
    if (end) {
      state = end.finished === 'yes' && end.difficulty ? 'With difficulty' : LEG_STATE[end.finished] ?? 'Could not tell';
      reason = end.reason ?? end.difficulty;
    } else if (started) [state, reason] = ['Could not tell', 'the walk did not end'];
    else if (skipped) reason = skipped.reason;
    else if (leg.after && stateOf.get(leg.after) !== 'Done' && stateOf.get(leg.after) !== 'With difficulty') reason = `the side before it (${leg.after}) did not finish`;
    stateOf.set(leg.id, state);
    line.push({
      kind: 'leg', id: leg.id, role: leg.role, device: leg.device ?? 'computer', ...(leg.after ? { after: leg.after } : {}),
      state, finished: end?.finished ?? 'not_checked', understood: end?.understood ?? 'not_checked',
      ...(reason ? { reason: String(reason).slice(0, 200) } : {}), ...(lost ? { lostInHandover: true } : {}),
      by: end?.by ?? null, steps: end?.steps ?? null, frames: end?.frames ?? [],
      startedAt: started?.at ?? null, endedAt: end?.at ?? null, ...(end?.check ? { check: end.check } : {}),
    });
  }
  // The chain's state is the worst of its legs and its handovers, by the same rule the server uses
  // (shared/checks/story.ts, chainStateOfStory), so the plugin and the server say the same thing about one chain.
  // A leg keeps its own state. A handover that went wrong while the receiver still finished is With difficulty;
  // with the receiver not finishing it is Blocked; a side nobody could look at is Could not tell.
  const legRows = line.filter((x) => x.kind === 'leg'), hRows = line.filter((x) => x.kind === 'handover');
  let worst = null;
  line.forEach((x, index) => {
    const st = x.kind === 'leg' ? x.state
      : x.answer === 'could_not_tell' ? 'Could not tell'
      : x.answer === 'went_wrong' ? (['Done', 'With difficulty'].includes(stateOf.get(x.to)) ? 'With difficulty' : 'Blocked') : null;
    if (st && (!worst || WORST.indexOf(st) < WORST.indexOf(worst.state))) worst = { state: st, index };
  });
  const state = worst?.state ?? 'Not checked';
  const broken = worst && state !== 'Done' ? worst.index : -1;
  const b = broken < 0 ? null : line[broken];
  const times = events.map((e) => e.at).filter(Boolean).sort();
  return {
    schema: STORY_SCHEMA,
    scenario: plan.scenario, variant: plan.variant, site: plan.site, run: plan.run ?? null,
    witness: legRows.find((l) => l.by)?.by ?? null,
    roles: (plan.roles ?? []).map((r) => ({ id: r.id, who: r.who, identity: r.identity ?? null })),
    line,
    brokeAt: b ? { index: broken, kind: b.kind, id: b.id, role: b.kind === 'handover' ? b.toRole : b.role, lostInHandover: b.kind === 'handover' && b.answer === 'went_wrong', failed: b.kind === 'handover' ? b.failed ?? 'arrived' : b.finished === 'no' ? 'finished' : null, reason: b.reason ?? null } : null,
    answers: {
      arrived: roll(hRows.map((h) => (h.answer === 'arrived' ? true : h.answer === 'went_wrong' ? false : h.answer === 'could_not_tell' ? 'could_not_tell' : null))),
      finished: roll(legRows.map((l) => tri(l.finished) ?? (l.finished === 'could_not_tell' ? 'could_not_tell' : null))),
      understood: roll(legRows.map((l) => tri(l.understood))),
    },
    state,
    startedAt: times[0] ?? null, endedAt: times.at(-1) ?? null,
  };
}

/** One row per variant. Variants are conditions of one scenario: shown side by side, never added together. */
export function compareStories(stories) {
  return stories.map((s) => ({
    variant: s.variant?.id ?? null, say: s.variant?.say ?? null, state: s.state,
    arrived: s.answers.arrived, finished: s.answers.finished, understood: s.answers.understood,
    brokeAt: s.brokeAt ? `${s.brokeAt.kind} ${s.brokeAt.id} (${s.brokeAt.role})` : null,
    lostInHandover: s.brokeAt?.lostInHandover ?? false,
    reason: s.brokeAt?.reason ?? null,
    seconds: s.line.filter((x) => x.kind === 'handover' && x.seconds !== null).map((x) => ({ handover: x.id, seconds: x.seconds })),
  }));
}

/** The handovers of a story in the shape shared/journey-projection.ts takes for a journey's `chain.handovers`. */
export const handoversOf = (story) => story.line.filter((x) => x.kind === 'handover').map((h) => ({
  from: h.from, to: h.to, arrived: h.arrived, finished: h.finished, understood: h.understood, failed: h.failed,
  sent: h.sent, received: h.received, differed: h.differed, seconds: h.seconds, answer: h.answer, ...(h.reason ? { reason: h.reason } : {}), ...(h.fields ? { fields: h.fields } : {}),
}));

/** The saved stories of a run (one per variant folder), with every frame's path made relative to the run folder. */
export function storiesOfRun(run) {
  const out = [];
  let dirs = [];
  try {
    dirs = fs.readdirSync(run, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    return out;
  }
  for (const dir of dirs) {
    let story = null;
    try {
      story = JSON.parse(fs.readFileSync(path.join(run, dir, 'story.json'), 'utf8'));
    } catch {
      continue;
    }
    if (story?.schema !== STORY_SCHEMA || !Array.isArray(story.line)) continue;
    const rel = (f) => path.posix.join(dir, String(f).split(path.sep).join('/'));
    const sideIn = (x) => (x?.frame?.file ? { ...x, frame: { ...x.frame, file: rel(x.frame.file) } } : x);
    out.push({ ...story, line: story.line.map((x) => (x.kind === 'handover' ? { ...x, sent: sideIn(x.sent), received: sideIn(x.received) } : { ...x, frames: (x.frames ?? []).map(rel) })) });
  }
  return out;
}
/** Every frame a story points at (run-relative): what an upload must carry for both sides to be shown. */
export const framesOfStories = (stories) => [...new Set((stories ?? []).flatMap((s) => (s.line ?? []).flatMap((x) => (x.kind === 'handover' ? [x.sent?.frame?.file, x.received?.frame?.file] : x.frames ?? []))).filter((f) => typeof f === 'string'))];
