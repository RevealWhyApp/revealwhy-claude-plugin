#!/usr/bin/env node
/**
 * job-check ⇄ RevealWhy (optional; nothing here runs unless the user asks to connect or to send a run).
 *
 *   node connect.mjs result  --run <run folder> --summary <summary.json> --jobs <jobs.json>
 *        Writes into the run: job-check-result.json (job-check-result/2, vendor/job-check-result.ts), findings.json and
 *        inventory.json (jobs.yaml as JSON). Local only: no network. Prints {result, findings, jobs, keep}; "keep" says
 *        whether the run has something to keep.
 *        It saves what each walk's own record supports (walk.json and actions.jsonl, written by the driver; witness.mjs):
 *        a done needs every done-when item seen after the start, with a picture; a not done needs a walk the product or
 *        the visitor ended (a walk with an interruption code is could not tell, with that code). Each verdict it changed
 *        is listed under "adjusted". A not done whose give-up has no cause the driver recorded (its patience budget, a
 *        covered control, a server answer, a press that changed nothing: witness.mjs recordedCause) waits for a second
 *        fresh visitor: then nothing is written and the slots are listed under "secondWalk". The summary's severity and
 *        strength words do not decide it. The measured viewport names the device.
 *        Added to job-check-result/2, all optional for the server: result.plugin {name, version}, result.build {mark,
 *        markAtEnd}, run.doneWhenSeen, run.interruption, run.viewport, step.frameCheck, finding.anchor {kind, path, control}.
 *   node connect.mjs status  [--repo <folder>]
 *        Whether this repository is linked and this machine holds the linked product's key. No network.
 *   node connect.mjs start   --run-site <the run's site> [--host <https://…>]
 *        Device-code sign-in, step 1: prints the code and the address the user opens in their own browser. There they
 *        sign in, pick the product they own (or add the run's site as a new one) and tick the scopes.
 *   node connect.mjs finish  --run-site <the run's site> [--confirm-site] [--repo <folder>]
 *        Step 2: waits for the approval. The key (bound to that ONE product, 90 days) is stored owner-only in
 *        ~/.job-check/keys/<productId>.key, which the guard keeps every Claude tool out of. The repository is linked
 *        (<repo>/.job-check/revealwhy.json: address and product, no secret), unless the product's site is not the run's
 *        site: then it asks first, and links only with --confirm-site.
 *   node connect.mjs preview --run <run folder> [--replays <folder>] [--release <label>] [--repo <folder>]
 *        Shows exactly what would be sent (the result, the jobs, the findings, each file with its size and kind) and
 *        writes <run>/upload-preview.json. Nothing is sent.
 *   node connect.mjs upload  --run <run folder> --yes [--replays <folder>] [--release <label>] [--repo <folder>]
 *        Sends that preview, unchanged, to the linked product, only with --yes and only after the preview: a run that
 *        changed since its preview is refused. Then prints what changed since the last run sent (the server's diff).
 *
 * Server contract (Engine, 5 Dec; built against the self-test's stub, test/stub-revealwhy.mjs):
 *   POST /api/free/start {client:"job-check", mode:"sign_in", scopes}        → 201 {claim_code, user_code, verify_url, expires_in, interval}
 *   GET  /api/projects/:id/jobs                                              → {version, roles, jobs, visitorPatience?} (version null: no list yet)
 *   PUT  /api/projects/:id/jobs {base_version, schema:"job-list/1", roles, jobs, source:"plugin"}
 *        → 201 {version} | 409 {code:"stale_version", current} | 400 {code, path, problems} | 403 (the key lacks write:jobs)
 * J3: `connect.mjs jobs pull` keeps the product's stored list in <repo>/.job-check/jobs.json (and its version in
 * jobs-version.json); `connect.mjs jobs push --jobs <jobs.json>` checks the list here first, then stores it as the next
 * version (never over a version it has not seen: a 409 says pull first). An upload carries the version it walked.
 *   POST /api/free/claim {claim_code}   (every interval s)                    → 202 pending | 200 {status:"approved", api_key, project_id,
 *        project_name, project_site?, expires_at, scopes} | 403 denied/not_owner | 410 expired/claimed | 409 too_many_keys | 404 | 400
 *   POST /api/projects/:id/job-import {result, inventory, findings, files:[{sha256,bytes,type,role}], release_label?} (≤ 2 MB)
 *        → 201 {import_id, release_no, missing, url, jobs: [{id, url}]} | 200 (the same result again) | 429 {code:"import_limit"} | 400 {code, path}
 *          (G15: url is the check's page, jobs[].url each job's permalink; G33: both on the app's origin, with path relative)
 *   PUT  /api/projects/:id/job-import/:importId/files/:sha256   raw bytes   → 204 | 400
 *   GET  /api/projects/:id/job-check/diff?import=<id>&against=<id>          → per job fixed|newly_broken|still_broken|still_done|got_harder|got_easier|cannot_compare|not_checked,
 *                                                                            and per route (new_route, route_not_run)
 * Locally, with no account: `connect.mjs diff --run <this run> --against <an earlier run>` compares the same way.
 * The claim code is sent only to /api/free/claim and never printed. Every call goes only to the linked host, over https
 * (http only for 127.0.0.1 / localhost), never through a redirect. A key is never printed.
 */
import { conflicts } from './meaning.mjs';
import { fileURLToPath } from 'node:url';
import { validActorChecks } from './actor-checks.mjs';
import { framesOfStories, storiesOfRun } from './parties/story.mjs';
import { anchorOf, deviceOfViewport, doneWhenSupport, INTERRUPTIONS, pluginInfo, recordedCause, WALK_SCHEMA } from './witness.mjs';
import { withPatience, stepRealism, evidenceRealism, walkDir, believedDone, slowStep } from './visitor/realism-result.mjs'; // lane 6
import { nextPerson } from './visitor/people.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { asVisitorResult, GAVE_UP } from './gates/visitor-stop.mjs';
import * as http from 'node:http';
if (process.env.NODE_USE_ENV_PROXY !== '0' && (process.env.HTTPS_PROXY || process.env.https_proxy)) http.setGlobalProxyFromEnv?.();

/** The RevealWhy address. Single placeholder, like the README's PUBLIC_REPO: replace once the public host is fixed. */
// the RevealWhy API (the same host as the revealwhy plugin's MCP server); REVEALWHY_HOST or --host overrides it
export const DEFAULT_HOST = 'https://beta.revealwhy.com';
export const SCOPES = ['read:attention', 'write:job_import', 'read:job_check', 'write:jobs'];
export const RESULT_SCHEMA = 'job-check-result/2';
// W2: /2 adds RouteRun.cite and the visitor's step why/expected, and numbers each attempt; a /1 run folder still uploads
const RESULT_SCHEMAS = ['job-check-result/1', RESULT_SCHEMA];
export const FINDING_KINDS = ['hidden_way', 'misread_word', 'dead_end', 'permission_dead_end', 'no_effect', 'route_disagrees', 'assistant_off_task', 'contradicting_status', 'covered_action', 'slow_response', 'unclear_words'];
// the kind /2 added (the banner rule, the coordinator's final ruling of 12 Dec: a key action hidden behind a cookie banner,
// a chat window or another box), with its /1 kind: `result --kinds v1` writes it for a RevealWhy that does not read it
// yet (coveredBy and the finding's words keep what covered the press)
export const NEW_KINDS = { covered_action: 'hidden_way' };
/** Kinds added later (slow_response: only from a recorded time; unclear_words: a control or a message that does not say what it
 * does or what to do next), with the /1 kind `--kinds v1` writes. RevealWhy keeps a kind it does not know as a plain finding. */
export const LATER_KINDS = { slow_response: 'no_effect', unclear_words: 'misread_word' };
const wireKind = (kind, kinds) => (kinds === 'v1' ? NEW_KINDS[kind] ?? LATER_KINDS[kind] ?? kind : kind);
const COVER_KINDS = ['consent', 'chat', 'other'];
export const STRENGTHS = ['measured', 'accessibility_tree', 'before_after', 'visual'];
/** findings.md's severities ("blocks the job" …), on the wire as RevealWhy's words. */
export const SEVERITIES = ['blocks_the_job', 'hidden_way', 'misread', 'extra_steps'];
/** A remark about something concrete on a screen that stopped nobody. It goes out as the mildest severity the server knows,
 * with `minor: true` beside it, and changes no verdict. */
const MINOR = 'minor';
const wireSeverity = (x) => (severityOf(x) === MINOR ? 'extra_steps' : severityOf(x));
const severityOf = (x) => String(x ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
const MAX_MANIFEST = 2 * 1024 * 1024;

const args = process.argv.slice(2);
const one = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const has = (k) => args.includes(k);
const out = (o) => console.log(JSON.stringify(o));
const fail = (why, extra = {}) => {
  out({ ok: false, why, ...extra });
  process.exit(2);
};
const HOME = () => path.join(os.homedir(), '.job-check');
const KEYS = () => path.join(HOME(), 'keys');
const keyFile = (id) => path.join(KEYS(), `${id}.key`);
const PENDING = () => path.join(HOME(), 'pending-sign-in.json'); // holds the claim code: owner only, never printed
const repoDir = () => path.resolve(one('--repo') ?? process.cwd());
function accessInfo(stored) {
  const scopes = Array.isArray(stored?.scopes) ? stored.scopes : null;
  const expiresAt = stored?.expiresAt ?? null;
  const expired = !!expiresAt && Date.parse(expiresAt) <= Date.now();
  const allows = scope => expired ? false : scopes?.includes(scope) ?? null;
  return {site:stored?.site ?? null, scopes, expiresAt, expired,
    canReadJourneys:allows('read:job_check'), canRun:allows('run:tests'), canSave:allows('write:job_import'),
    runsFolder:path.join(repoDir(),'.job-check','runs')};
}
const linkFile = () => path.join(repoDir(), '.job-check', 'revealwhy.json');
const jobsVersionFile = () => path.join(repoDir(), '.job-check', 'jobs-version.json');
const importsFile = () => path.join(repoDir(), '.job-check', 'imports.json');
const readJson = (f, dflt = null) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return dflt;
  }
};
const writeSecret = (f, v) => {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(f, v, { mode: 0o600 });
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const safeId = (x) => /^[A-Za-z0-9_-]{1,64}$/.test(String(x ?? ''));

function checkHost(h) {
  let u;
  try {
    u = new URL(h);
  } catch {
    fail(`not an address: ${h}`);
  }
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) fail('RevealWhy is reached over https only');
  return u.origin;
}
async function call(host, method, p, { token, json, body, type, apiKeyHeader } = {}) {
  const r = await fetch(new URL(p, host), {
    method,
    redirect: 'error', // a key never follows a redirect elsewhere
    headers: { ...(token && apiKeyHeader ? { 'x-api-key':token } : token ? { authorization: `Bearer ${token}` } : {}), ...(json !== undefined ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) },
    body: json !== undefined ? JSON.stringify(json) : body,
  }).catch(() => null);
  if (!r) return { status: 0, data: {error:'Cannot reach RevealWhy. Check your network and proxy settings before retrying.'} };
  const text = await r.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { text: text.slice(0, 200) };
  }
  return { status: r.status, data, retryAfter: Number(r.headers.get('retry-after')) };
}

// ───────────────────────────── the result (local) ─────────────────────────────

const VERDICT_OF = { done: 'done', 'done with a struggle': 'done_with_struggle', 'not done': 'not_done', could_not_tell: 'could_not_tell', 'could not tell': 'could_not_tell', 'reached the send step': 'could_not_tell', 'skipped (budget)': 'could_not_tell' };
const ROUTE_OF = { menus: 'screen', screen: 'screen', help: 'help', assistant: 'assistant' };
/** What each interruption code means for the verdict, in the words the page shows. */
const WHY_INTERRUPTED = {
  site_unreachable: 'The site did not answer (before or after the walk), so this walk says nothing about the product.',
  sign_in_failed: 'The test account could not sign in, so the journey was not walked as that role.',
  session_expired: 'The test session was lost during the walk and could not be restored.',
  our_guard: 'Our own safety stop ended this walk, not the product.',
  budget: 'The walk used up its step budget before the journey ended.',
  build_changed: 'The site was updated during the walk (its build mark changed), so the walk mixes two builds. Walk it again.',
};

/** The job's verdict over its runs: shared/results/job-check.ts jobVerdict, the same rule line for line (types dropped). */
export function jobVerdict(runs) {
  const told = runs.filter((r) => r.verdict !== 'could_not_tell');
  if (!told.length) return { verdict: 'could_not_tell', why: 'Could not tell: no run of this job was ended by the product or the visitor.' };
  const done = told.filter((r) => r.verdict === 'done').length;
  const struggled = told.filter((r) => r.verdict === 'done_with_struggle').length;
  const notDone = told.length - done - struggled;
  if (notDone === told.length) return { verdict: 'not_done', why: `Not done in ${told.length === 1 ? 'the run' : `any of the ${told.length} runs`}.` };
  if (done === told.length) return { verdict: 'done', why: `Done in ${told.length === 1 ? 'the run' : `all ${told.length} runs`}, with no struggle.` };
  if (notDone > 0) return { verdict: 'done_with_struggle', why: `The runs disagreed: done in ${done + struggled} of ${told.length}, not done in ${notDone}.` };
  return { verdict: 'done_with_struggle', why: `Done in ${told.length === 1 ? 'the run' : `all ${told.length} runs`}, with a struggle in ${struggled}.` };
}

// ───────────────────────────── the local compare (no account needed) ─────────────────────────────

const OK = (v) => v === 'done' || v === 'done_with_struggle';
/** The verdict-to-verdict rule, for a whole job or one route: shared/job-import.ts verdictChange, line for line. */
export function verdictChange(a, b) {
  if (a === undefined || b === undefined || a === null || b === null || a === 'could_not_tell' || b === 'could_not_tell') return 'cannot_compare';
  if (a === 'done' && b === 'done_with_struggle') return 'got_easier';
  if (a === 'done_with_struggle' && b === 'done') return 'got_harder';
  if (OK(a) && OK(b)) return 'still_done';
  if (OK(a)) return 'fixed';
  if (OK(b)) return 'newly_broken';
  return 'still_broken';
}
const DIFF_ROUTES = ['screen', 'assistant', 'help'];
// G30 (the compare rules of 12 Dec): each route AND device is its own slot; never infer a computer from a missing device
const DEVICES = ['computer', 'phone', 'tablet'];
const COMPARE_DEVICES = [...DEVICES, 'unknown'];
const slotKey = (route, device) => `${route}\u0000${device}`;
const routeVerdicts = (j) => {
  const out = new Map();
  for (const route of DIFF_ROUTES)
    for (const device of COMPARE_DEVICES) {
      const runs = (j?.runs ?? []).filter((r) => r.route === route && (DEVICES.includes(r.device) ? r.device : 'unknown') === device);
      if (runs.length) out.set(slotKey(route, device), jobVerdict(runs).verdict);
    }
  return out;
};
// a finding's identity across checks (shared/job-import.ts, line for line): its place and words, normalised, whichever job
// saw it; or the same place with words that mostly agree (Jaccard of words longer than 2 letters ≥ 0.6)
const normPlace = (p) => String(p ?? '').trim().toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '');
const normWords = (w) => String(w ?? '').toLowerCase().replace(/\bf\d+\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const wordSet = (w) => new Set(normWords(w).split(' ').filter((t) => t.length > 2));
function fnv(x) {
  let h = 0x811c9dc5;
  for (let i = 0; i < x.length; i++) {
    h ^= x.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
export const findingFingerprint = (f) => `fp_${fnv(`${normPlace(f.place)}\u0000${normWords(f.words)}`)}`;
export function sameFinding(a, b) {
  if (findingFingerprint(a) === findingFingerprint(b)) return true;
  if (normPlace(a.place) !== normPlace(b.place)) return false;
  const x = wordSet(a.words);
  const y = wordSet(b.words);
  if (!x.size || !y.size) return false;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both) >= 0.6;
}
const matchIn = (f, list) => list.find((g) => sameFinding(f, g));
// Keep offline matching in step with shared/job-import.ts. IDs can be reused.
function sameIdAcross(a, b) {
  if (!a.id || a.id !== b.id || a.kind !== b.kind || a.jobId !== b.jobId) return false;
  const x = wordSet(a.words), y = wordSet(b.words);
  const common = [...x].filter((word) => y.has(word));
  const useful = common.filter((word) => !/^(the|and|but|for|that|with|does|not|when|button|this|from)$/.test(word));
  return useful.length > 0 && (common.length / (x.size + y.size - common.length) >= 0.3 ||
    (normPlace(a.place) === normPlace(b.place) && useful.length >= 2));
}
/** G13: the places a check looked at: every page its walks stood on (address and screen name) and every page a verdict cites. */
export function visitedPlaces(jobs) {
  const out = new Set();
  for (const j of jobs ?? [])
    for (const r of j.runs ?? []) {
      for (const st of r.steps ?? []) {
        out.add(normPlace(st.page));
        if (st.pageName) out.add(normPlace(st.pageName));
      }
      for (const c of r.cite ?? []) out.add(normPlace(c.page));
    }
  out.delete('');
  return out;
}
/**
 * This run's result against an earlier one, the server's rule (shared/job-import.ts diffImports, the compare rules of 12 Dec):
 * per job, read only from the route-and-device slots walked in BOTH runs (a slot new in this run never moves the job);
 * each slot says its own change (route lines carry device), one with no earlier check new_route, one walked before and
 * not now route_not_run; no slot in both: cannot_compare. A finding belongs to the product (place and words, any job;
 * job_ids lists where it was seen). A missing finding is never automatically closed.
 */
export function diffResults(to, from) {
  const nowJ = new Map((to.jobs ?? []).map((j) => [j.id, j]));
  const thenJ = new Map((from.jobs ?? []).map((j) => [j.id, j]));
  const ids = [...new Set([...nowJ.keys(), ...thenJ.keys()])];
  const jobs = ids.map((id) => {
    const a = nowJ.get(id);
    const b = thenJ.get(id);
    if (!a) return { id, name: String(b?.goal ?? id), before: b?.verdict ?? null, after: b?.verdict ?? null, change: 'not_checked' };
    const definition = side => {
      const job = side.inventory?.jobs?.find(j => j.id === id);
      return JSON.stringify([job?.role, job?.goal, job?.done_when]);
    };
    const comparable = b && a.goal?.trim() && definition(to) === definition(from) && a.side === b.side && a.goal?.trim().replace(/\s+/g, ' ') === b.goal?.trim().replace(/\s+/g, ' ');
    const now = routeVerdicts(a);
    const then = routeVerdicts(b);
    const matches = (j, k) => (j.runs ?? []).filter(r => slotKey(r.route, DEVICES.includes(r.device) ? r.device : 'unknown') === k);
    const same = k => new Set([...matches(a,k), ...matches(b,k)].map(r => r.by)).size === 1;
    const criteria = to.inventory?.jobs?.find(j => j.id === id)?.done_when;
    const disputed = !a.side || !Array.isArray(criteria) || !criteria.length ||
      !criteria.every(c => typeof c === 'string' && c.trim() && c.trim().toLowerCase() !== 'none given') ||
      (a.doneWhenMet ?? a.done_when_met)?.length !== criteria.length || (to.findings ?? []).some(f => f.jobId === id && f.kind === 'contradicting_status') ||
      (a.doneWhenMet ?? a.done_when_met ?? []).includes(false);
    const routes = now.size && then.size
      ? DIFF_ROUTES.flatMap((route) => COMPARE_DEVICES.map((device) => [route, device])).filter(([r, d]) => now.has(slotKey(r, d)) || then.has(slotKey(r, d))).map(([route, device]) => {
          const after = now.get(slotKey(route, device)) ?? null;
          const before = then.get(slotKey(route, device)) ?? null;
          const other = before === null ? then : now;
          const crossed = (before === null || after === null) && COMPARE_DEVICES.some((d) =>
            (d === 'unknown') !== (device === 'unknown') && other.has(slotKey(route, d)));
          const k = slotKey(route, device);
          let change = !comparable || crossed ? 'not_comparable' : before === null ? 'new_route'
            : after === null ? 'route_not_run' : !same(k) ? 'not_comparable' : verdictChange(after, before);
          if (before && after && (a.verdict === 'could_not_tell' || b.verdict === 'could_not_tell' ||
              (change === 'fixed' && (disputed || device === 'unknown' || !matches(a,k)[0]?.by || matches(a,k).some(r => !OK(r.verdict)))))) change = 'cannot_compare';
          return { route, device, before, after, change };
        })
      : [];
    let change;
    if (!comparable) change = 'cannot_compare';
    else if (routes.length && a.verdict !== 'could_not_tell' && b.verdict !== 'could_not_tell') {
      const both = [...now.keys()].filter((k) => then.has(k) && same(k));
      change = both.length ? verdictChange(jobVerdict(both.map((k) => ({ verdict: now.get(k) }))).verdict, jobVerdict(both.map((k) => ({ verdict: then.get(k) }))).verdict) : 'cannot_compare';
    } else change = now.size || then.size ? 'cannot_compare' : verdictChange(a.verdict, b?.verdict);
    if (change === 'fixed') {
      const blocks = routes.filter(r => r.before === 'not_done');
      if (blocks.some(r => r.change === 'still_broken')) change = 'still_broken';
      else if (!blocks.length || a.runs.some(r => !OK(r.verdict)) || disputed || blocks.some(r => r.change !== 'fixed')) change = 'cannot_compare';
    }
    if (['got_easier','still_done'].includes(change) && routes.some(r => r.before === 'not_done' && r.change !== 'fixed')) change = 'cannot_compare';
    return { id, name: String(a.goal ?? id), before: b?.verdict ?? null, after: a.verdict, change, ...(routes.length ? { routes } : {}) };
  });
  const nowAll = to.findings ?? [];
  const thenAll = from.findings ?? [];
  const uniq = (list) => list.reduce((out, f) => (matchIn(f, out) ? out : [...out, f]), []);
  const visited = (f) => {
    const j = nowJ.get(f.jobId);
    return j && j.verdict !== 'could_not_tell' && j.goal === thenJ.get(f.jobId)?.goal &&
      j.side === thenJ.get(f.jobId)?.side && visitedPlaces([j]).has(normPlace(f.place));
  };
  const jobsOf = (f, side) => [...new Set(side.filter((g) => sameFinding(f, g)).map((g) => g.jobId))];
  const now = uniq(nowAll);
  const before = uniq(thenAll);
  const fNow = new Map(now.map((f) => [findingFingerprint(f), f]));
  const fThen = new Map(before.map((f) => [findingFingerprint(now.find((g) => sameIdAcross(f, g)) ?? matchIn(f, now) ?? f), f]));
  const brief = (f, side, state) => {
    const previous = state === 'still' ? fThen.get(findingFingerprint(f)) : null;
    const key = findingFingerprint(previous && sameIdAcross(previous, f) ? previous : f);
    return { id: f.id, key, jobId: f.jobId, job_ids: jobsOf(f, side), words: f.words, state };
  };
  const findings = [
    ...[...fNow].map(([k, f]) => brief(f, nowAll, fThen.has(k) ? 'still' : 'new')),
    ...[...fThen].filter(([k]) => !fNow.has(k)).map(([, f]) => brief(f, thenAll, visited(f) ? 'not_seen_again' : 'not_checked')),
  ];
  return { jobs, findings };
}

const actionsOf = (walkDir) =>
  (() => {
    try {
      return fs.readFileSync(path.join(walkDir, 'actions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  })();

/**
 * summary.json, written by the main session from the checked reports (only what the verifier kept):
 * { product, site, startedAt, finishedAt, notes?: [..],
 *   jobs: [{ id, role, goal, critical?, routes: [{ route: "menus"|"help"|"assistant", by?: "agent"|"simulation", walk: "<folder under the run>", device?: "computer"|"phone"|"tablet",
 *            verdict: "done"|"done with a struggle"|"reached the send step"|"not done"|"could_not_tell"|"skipped (budget)",
 *            why, cite: [log lines], struggle?: [..], visitorSaid?, wordsNotUnderstood?: [..],
 *            lostAt?: { line, control }, key?: [log line | { line, caption (cut to 120 on a word) }, ≤ 8 with the stuck one] }], routesNotRun?: [{ route, why }],
 *            summary? (≤ 160), doneWhenMet?: [true|false, one per done_when item of the job list] }],
 *   findings: [{ id, jobId, route, kind (FINDING_KINDS), severity ("blocks the job"|"hidden way"|"misread"|"extra steps"|"minor"), strength (STRENGTHS), place, words,
 *                evidence: [{ walk, line }], certainty?: "seen once"|"confirmed", status?, firstSeen?, lastSeen?, issue?,
 *                title? (≤ 90), impact? (≤ 160), change? (≤ 200) }] }
 */
export function buildResult(run, summary, { kinds = 'v2', listJobs = null } = {}) {
  const problems = [];
  const adjusted = []; // each verdict the record did not support: {job, route, walk, from, to, why}
  const secondWalk = []; // each slot that needs a second fresh visitor before this run can be saved
  const records = []; // the walks' own records (walk.json), for the result's build mark
  // the results page's plain words (all optional; the page falls back without them): checked for length here
  const plain = (v, max, where) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'string' || !v.trim() || v.length > max) {
      problems.push(`${where} is plain text of at most ${max} characters`);
      return undefined;
    }
    return v.trim();
  };
  const walkOf = (w) => {
    const d = path.resolve(run, String(w ?? ''));
    if (!d.startsWith(path.resolve(run) + path.sep)) problems.push(`walk "${w}" is not inside the run folder`);
    return d;
  };
  const reviews = [];
  const reserved = new Set((summary.findings ?? []).map(f => f.id));
  let sequence = 0;
  const walkRun = new Map(); // a walk folder → its attempt number, for the findings' evidence
  const jobs = (summary.jobs ?? []).map((j) => {
    if (j.actorChecks !== undefined && !validActorChecks(j.actorChecks)) problems.push(j.id + ": invalid actorChecks");
    if (!safeId(j.id)) problems.push(`job id "${j.id}"`);
    // lane 6: each route's verdict as its patience record allows, with the record and the way (visitor/realism-result.mjs)
    j = { ...j, routes: (j.routes ?? []).map((r) => { const d = walkDir(run, r.walk); return d ? withPatience(r, d, actionsOf(d)) : r; }) };
    const attempts = {}; // per route: the nth walk of that route for this job is attempt n
    // G34: a route not walked (budget) is no run: it goes to routesNotRun with its why, never could_not_tell
    // lane 9: a visitor's own stop (could not find, did not wait, lost patience) is the result, not "could not tell"
    const routes = (j.routes ?? []).map((r) => {
      let lines = [];
      try { lines = r?.walk ? actionsOf(walkOf(r.walk)) : []; } catch { /* the walk's folder is checked below */ }
      return asVisitorResult(r, lines);
    });
    const notWalked = routes.filter((r) => r.verdict === 'skipped (budget)').map((r) => ({ route: ROUTE_OF[r.route] ?? r.route, why: 'Not walked: this run\u2019s budget ran out first.' }));
    const runs = routes.filter((r) => r.verdict !== 'skipped (budget)').map((r) => {
      const route = ROUTE_OF[r.route];
      const verdict = VERDICT_OF[r.verdict];
      if (r.by !== undefined && !['agent', 'simulation'].includes(r.by)) problems.push(j.id + ': a plugin run must be agent or simulation');
      if (!route) problems.push(`${j.id}: route "${r.route}"`);
      if (!verdict) problems.push(`${j.id}: verdict "${r.verdict}"`);
      const cite = (r.cite ?? []).map(Number);
      if (!cite.length) problems.push(`${j.id} ${r.route}: the verdict cites no action-log line`);
      const dir = walkOf(r.walk);
      const lines = actionsOf(dir);
      // the driver's own record of this walk (witness.mjs); a walk without one supports neither done nor not done
      const rec = (() => { const w = readJson(path.join(dir, 'walk.json')); return w?.schema === WALK_SCHEMA ? w : null; })();
      if (rec) records.push(rec);
      // Only accept paired frames in this walk. Retain the observation, not raw page text.
      const seen = new Set();
      for (const line of lines) for (const hit of Array.isArray(line.meaning) ? line.meaning : []) {
        if (!hit || !Object.hasOwn(conflicts, hit.kind) || seen.has(hit.kind) || !line.screenshot) continue;
        const earlier = lines.find(l => l.step === hit.from && l.screenshot && l.line <= line.line);
        if (!earlier) continue;
        const continuation = hit.continued && lines.find(l => l.step === hit.continued && l.screenshot && l.line > earlier.line && l.line < line.line);
        if (hit.continued && !continuation) continue;
        seen.add(hit.kind);
        const copy = conflicts[hit.kind];
        while (reserved.has('meaning-' + (++sequence))) {}
        reviews.push({ id: 'meaning-' + sequence, jobId:j.id, route:r.route,
          kind:'contradicting_status', severity:'misread', strength:'visual', ...copy,
          place: String(line.title || j.goal).slice(0,160), words:copy.title,
          evidence: [...new Set([earlier.line,...(continuation ? [continuation.line] : []),line.line])].map(line => ({walk:r.walk,line})) });
      }
      for (const c of cite) if (!lines.some((l) => l.line === c)) problems.push(`${j.id} ${r.route}: cited line ${c} is not in ${r.walk}/actions.jsonl`);
      const steps = lines
        .filter((l) => !['start', 'stop'].includes(l.action))
        .map((l, i, all) => ({ n: l.line, verb: l.action, control: l.name ?? l.label ?? null, page: l.screen ?? '', pageName: l.title ?? null, shot: l.screenshot ? `${r.walk}/${l.screenshot}` : null, ...(l.frameCheck === 'ok' || l.frameCheck === 'flat' ? { frameCheck: l.frameCheck } : {}), why: String(l.visitorWhy ?? ''), expected: String(l.expected ?? ''), changed: i === 0 ? true : (all[i - 1].screen !== l.screen || all[i - 1].screenshot !== l.screenshot), refused: l.result === 'refused' || l.result === 'stopped by our guard' ? l.why ?? l.result : null }));
      for (const st of steps) {
        const l = lines.find(line => line.line === st.n);
        Object.assign(st, stepRealism(dir, l)); // lane 6: load, candidates, firstLook, attention
        const box = l?.targetBox, {width, height} = l?.viewport ?? {};
        if (!st.shot || l.screenChanged !== false || !box || !width || !height || !['click','tap','press'].includes(l.action) || st.refused) continue;
        const left = Math.max(0, box.x), top = Math.max(0, box.y);
        const right = Math.min(width, box.x + box.w), bottom = Math.min(height, box.y + box.h);
        if (right > left && bottom > top) st.marks = [{kind: 'action', x: (left + right) * 50 / width, y: (top + bottom) * 50 / height}];
      }
      // the frames worth showing (at most 8 per run): the ones the summary names, and the stuck step
      // a key frame is a log line, or {line, caption} (the strip's caption, at most 120 characters)
      const annotations = new Map();
      const captions = new Map();
      const keyGiven = (Array.isArray(r.key) ? r.key : []).map((x) => {
        if (x && typeof x === 'object') {
          // the server keeps at most 120 characters: a longer caption is cut on a word
          if (Array.isArray(x.marks) && x.marks.length) annotations.set(Number(x.line), x.marks);
          const c = frameCaption(x.caption);
          if (c) captions.set(Number(x.line), c);
          return Number(x.line);
        }
        return Number(x);
      });
      // where the walk stopped: the summary's lostAt, or for a not done without one the last cited step (from the log)
      let lostLine = r.lostAt ? Number(r.lostAt.line) : verdict === 'not_done' && steps.some((st) => st.n === cite.at(-1)) ? cite.at(-1) : null;
      let lostControl = r.lostAt?.control ?? (lostLine === null ? null : steps.find((st) => st.n === lostLine)?.control ?? null);
      const keyLines = [...new Set([...keyGiven, ...(lostLine !== null ? [lostLine] : [])])];
      if (keyLines.length > 8) problems.push(`${j.id} ${r.route}: at most 8 key frames per run (the stuck step counts)`);
      for (const k of keyLines) if (!steps.some((st) => st.n === k)) problems.push(`${j.id} ${r.route}: key frame ${k} is not a step of ${r.walk}`);
      for (const st of steps)
        if (keyLines.includes(st.n)) {
          st.key = true;
          if (st.shot && annotations.has(st.n)) st.marks = [...(st.marks ?? []), ...annotations.get(st.n)];
          if (captions.has(st.n)) st.caption = captions.get(st.n);
        }
      const why = r.verdict === 'reached the send step' ? 'We stopped before the final send (sending is off on this site).' : r.verdict === 'skipped (budget)' ? 'Not walked: this run\u2019s budget ran out first.' : String(r.why ?? '');
      const shots = steps.filter((s) => s.shot);
      // ── the verdict the record supports ──
      const code = INTERRUPTIONS.includes(rec?.interruption) ? rec.interruption : null;
      const listed = listJobs?.find((x) => x.id === j.id)?.done_when;
      let finalVerdict = verdict;
      let finalWhy = why;
      let interruption = null;
      const refuse = (reason, withCode = false) => {
        adjusted.push({ job: j.id, route: r.route, walk: String(r.walk ?? ''), from: r.verdict, to: 'could_not_tell', why: reason });
        finalVerdict = 'could_not_tell';
        finalWhy = `Could not tell. ${reason}`;
        if (withCode) interruption = code;
      };
      if (OK(verdict)) {
        if (code === 'build_changed') refuse(WHY_INTERRUPTED[code], true);
        else {
          const support = doneWhenSupport(rec?.doneWhen, listed);
          const blind = support.ok ? rec.doneWhen.seen.find((e) => { const l = lines.find((x) => x.line === e.step); return !l?.screenshot || l.frameCheck === 'flat'; }) : null;
          const believed = support.ok ? null : believedDone(rec, code, lines, r.verdict); // lane 6: failed like a user is the result
          if (believed) {
            adjusted.push({ job: j.id, route: r.route, walk: String(r.walk ?? ''), from: r.verdict, to: 'not_done', why: believed.why });
            finalVerdict = 'not_done';
            finalWhy = `${believed.why} ${support.why}`;
            r = { ...r, believedDone: { step: believed.step, claimed: believed.claimed } };
            if (lostLine === null && believed.step !== null) [lostLine, lostControl] = [believed.step, steps.find((st) => st.n === believed.step)?.control ?? null];
          } else if (!support.ok) refuse(`The visitor reported "${r.verdict}", and the driver's record does not support it. ${support.why}`);
          else if (blind) refuse(`The visitor reported "${r.verdict}", but there is no picture of the screen that showed the done-when words (step ${blind.step}).`);
        }
      } else if (verdict === 'not_done') {
        if (!rec) refuse('There is no driver record of how this walk ended (another browser or an older plugin walked it), so it cannot be saved as not done.');
        else if (code) refuse(WHY_INTERRUPTED[code], true);
        else if (!rec.ended) refuse('The walk was not stopped through the driver, so how it ended is not on record.');
      } else if (verdict === 'could_not_tell' && code) interruption = code;
      else if (verdict === 'could_not_tell' && r.verdict !== 'reached the send step' && !lines.some((l) => l.result === 'stopped by our guard')) {
        // whatever the summary says, the record decides: the visitor ended the walk, nothing of ours did, and the success was
        // never on the screen. How it came to stop is not known from the record, so this is a stop like any other: without a
        // product cause on record it waits for a second visitor.
        const never = believedDone(rec, code, lines, r.verdict);
        if (never) {
          const reason = `The visitor stopped by itself, and the success was never shown. ${doneWhenSupport(rec.doneWhen, listed).why}`;
          adjusted.push({ job: j.id, route: r.route, walk: String(r.walk ?? ''), from: r.verdict, to: 'not_done', why: reason });
          finalVerdict = 'not_done';
          finalWhy = `${reason}${why ? ` ${why}` : ''}`;
          if (lostLine === null && never.step !== null) [lostLine, lostControl] = [never.step, steps.find((st) => st.n === never.step)?.control ?? null];
        }
      }
      const seenRecord = Array.isArray(rec?.doneWhen?.seen) ? rec.doneWhen.seen.map((e) => (e && Number.isInteger(e.step) ? { step: e.step, onScreenAtStart: e.onScreenAtStart === true } : null)) : null;
      const run = (attempts[route] = (attempts[route] ?? 0) + 1);
      walkRun.set(String(r.walk ?? ''), run);
      // the verdict's cited lines, each with its frame: the episode link (route + run + step + shot)
      const citeOut = cite.map((c) => {
        const l = lines.find((x) => x.line === c);
        return { step: c, shot: l?.screenshot ? `${r.walk}/${l.screenshot}` : null, page: l?.screen ?? '' };
      });
      return {
        route,
        run,
        ...(r.by ? { by: r.by } : {}),
        verdict: finalVerdict,
        // could_not_tell in job-check is always ours: our guard, our budget, our look-only rule or a known limit
        ...(finalVerdict === 'could_not_tell' ? { ours: true } : {}),
        ...(finalVerdict === 'not_done' && GAVE_UP.includes(r.gaveUp) ? { gaveUp: r.gaveUp } : {}),
        // the driver's code for a walk that neither the product nor the visitor ended; never a model's word
        ...(interruption ? { interruption } : {}),
        ...(seenRecord ? { doneWhenSeen: seenRecord } : {}),
        // G34: our safety stopped the walk at the send step: its own state on the page, with the step and the control
        ...(r.verdict === 'reached the send step'
          ? (() => {
              const at = lines.find((l) => l.result === 'stopped by our guard') ?? lines.find((l) => l.line === cite.at(-1));
              return at ? { reachedSend: { step: at.line, control: at.name ?? at.label ?? null } } : {};
            })()
          : {}),
        why: finalWhy,
        ...(r.patience ? { patience: r.patience, way: r.way } : {}), // lane 6
        ...(r.believedDone ? { believedDone: r.believedDone } : {}), // lane 6
        ...(rec?.person?.id ? { person: { id: String(rec.person.id), line: String(rec.person.line ?? '') } } : {}), // who this visitor was within the role
        cite: citeOut,
        // The measured viewport names the device. A summary that names another is an error; only a walk with no
        // measurement at all (an older log) keeps the device it was given. Missing evidence stays unknown.
        ...(() => {
          const ok = (v) => v && Number(v.width) > 0 && Number(v.height) > 0;
          const vp = ok(rec?.viewport) ? rec.viewport : lines.find((l) => ok(l.viewport))?.viewport;
          const viewport = vp ? { width: Math.round(Number(vp.width)), height: Math.round(Number(vp.height)) } : null;
          const measured = deviceOfViewport(viewport);
          if (measured && DEVICES.includes(r.device) && r.device !== measured) problems.push(`${j.id} ${r.route}: the summary says ${r.device}, but the walk measured a ${viewport.width}x${viewport.height} screen (${measured})`);
          const device = measured ?? (DEVICES.includes(r.device) ? r.device : undefined);
          return { device, ...(viewport ? { viewport } : {}) };
        })(),
        struggle: r.struggle ?? [],
        steps,
        lostAt: lostLine !== null ? { page: lines.find((l) => l.line === lostLine)?.screen ?? '', control: lostControl, step: lostLine } : null,
        wordsNotUnderstood: r.wordsNotUnderstood ?? [],
        misreads: [],
        visitorSaid: r.visitorSaid ?? null,
        stop: lines.find((l) => l.result === 'stopped by our guard')?.why ?? null,
        costUsd: 0,
        firstShot: shots[0]?.shot ?? null,
        stopShot: shots.at(-1)?.shot ?? null,
        actions: steps.filter((s) => !['look', 'scroll', 'wait'].includes(s.verb)).length,
      };
    });
    if (!runs.length) return null; // G34: a job with no route walked is left out (the server carries it as not checked)
    // ── a judgment needs a second witness; a recorded fact stands on one walk ──
    // Decided from the walk's own record (witness.mjs recordedCause), never from the summary's severity or strength
    // words: a slot (route and device) whose only told walk reads not done is saved when the driver measured the cause
    // of the give-up (the causes are listed there, and patience running out is not one of them). When the walk's end rests on the visitor's own account alone, a second fresh visitor walks the slot first. Visitors are
    // never steered onto one another's way: each walk is saved with the way it took.
    const nameOf = Object.fromEntries((j.routes ?? []).map((r) => [ROUTE_OF[r.route], r.route]));
    const walkOfRun = new Map((j.routes ?? []).filter((r) => r.verdict !== 'skipped (budget)').map((r, i) => [runs[i], String(r.walk ?? '')]));
    for (const key of new Set(runs.map((x) => slotKey(x.route, x.device ?? 'unknown')))) {
      const told = runs.filter((x) => slotKey(x.route, x.device ?? 'unknown') === key && x.verdict !== 'could_not_tell');
      if (told.length !== 1 || told[0].verdict !== 'not_done') continue;
      const [lone] = told;
      // one place decides (witness.mjs recordedCause): a cause the driver recorded stands on one walk; a give-up or a stop
      // on the visitor's own account is one person's behaviour and waits for a second fresh visitor
      const dir = walkOf(walkOfRun.get(lone));
      const cause = recordedCause(actionsOf(dir), lone.lostAt?.step ?? null, readJson(path.join(dir, 'patience.json')), { believedDone: !!lone.believedDone });
      const next = nextPerson(j.id, lone.person ? [lone.person.id] : []);
      if (!cause) secondWalk.push({ person: { JC_PERSON: next.id, line: next.line }, job: j.id, route: nameOf[lone.route] ?? lone.route, device: lone.device ?? 'unknown', why: lone.patience?.gaveUp ? 'one visitor gave up here (its patience ran out) and the driver recorded no product cause: a second visitor shows whether people split at this screen' : 'not done on the visitor\u2019s own account: the driver recorded no cause for the give-up' });
    }
    const jv = jobVerdict(runs);
    const summaryLine = plain(j.summary, 160, `${j.id}: summary`);
    let met;
    if (j.doneWhenMet !== undefined) {
      const items = listJobs?.find((x) => x.id === j.id)?.done_when;
      if (!Array.isArray(j.doneWhenMet) || !j.doneWhenMet.every((b) => typeof b === 'boolean')) problems.push(`${j.id}: doneWhenMet is a list of true/false`);
      else if (!Array.isArray(items) || items.length !== j.doneWhenMet.length) problems.push(`${j.id}: doneWhenMet has one true/false per done_when item of the job list (${Array.isArray(items) ? items.length : 'none'})`);
      else met = j.doneWhenMet;
    }
    // what the record says of each done-when item: met only when a walk that reads done saw it appear. The summary may
    // lower an item (the words appeared and the result is still wrong), never raise one the record does not hold.
    const listedItems = listJobs?.find((x) => x.id === j.id)?.done_when;
    if (Array.isArray(listedItems) && listedItems.length && runs.some((x) => x.doneWhenSeen?.length === listedItems.length)) {
      const onRecord = listedItems.map((_, i) => runs.some((x) => OK(x.verdict) && x.doneWhenSeen?.[i] && !x.doneWhenSeen[i].onScreenAtStart));
      met = met ? met.map((m, i) => m && onRecord[i]) : onRecord;
    }
    return { id: j.id, side: String(j.role ?? ''), goal: String(j.goal ?? ''), verdict: jv.verdict, why: jv.why, ...(summaryLine ? { summary: summaryLine } : {}), ...(met ? { doneWhenMet: met } : {}), ...(j.actorChecks ? { actorChecks: j.actorChecks } : {}), runs, routesNotRun: [...(j.routesNotRun ?? []).map((x) => ({ route: ROUTE_OF[x.route] ?? x.route, why: x.why })), ...notWalked], costUsd: 0 };
  });
  const walkedJobs = jobs.filter(Boolean);
  const findings = [...(summary.findings ?? []), ...reviews].map((f) => {
    if (!FINDING_KINDS.includes(f.kind)) problems.push(`${f.id}: kind "${f.kind}" (one of ${FINDING_KINDS.join(', ')})`);
    if (![...SEVERITIES, MINOR].includes(severityOf(f.severity))) problems.push(`${f.id}: severity "${f.severity}" (one of blocks the job, hidden way, misread, extra steps, minor)`);
    const minor = severityOf(f.severity) === MINOR;
    if (minor && !/["\u201c\u00ab].+["\u201d\u00bb]/s.test(String(f.words ?? ''))) problems.push(`${f.id}: a minor finding quotes the control or message on the screen it is about`);
    if (f.kind === 'slow_response' && f.strength !== 'measured') problems.push(`${f.id}: slow_response has strength measured`);
    if (!STRENGTHS.includes(f.strength)) problems.push(`${f.id}: strength "${f.strength}" (one of ${STRENGTHS.join(', ')})`);
    if (!(f.evidence ?? []).length) problems.push(`${f.id}: no evidence`);
    // a covered press: its coveredBy (kind, the covered control, the cover's words) and its kind agree
    if (f.coveredBy !== undefined) {
      const c = f.coveredBy;
      if (!c || !COVER_KINDS.includes(c.kind) || (c.control !== undefined && typeof c.control !== 'string') || typeof c.words !== 'string') problems.push(`${f.id}: coveredBy is {kind: consent|chat|other, control (when known), words}`);
      else if (f.kind !== 'covered_action') problems.push(`${f.id}: a covered press is kind covered_action`);
    } else if (NEW_KINDS[f.kind]) problems.push(`${f.id}: kind ${f.kind} needs its coveredBy (from the covered action-log line)`);
    let firstLine = null;
    const evidence = (f.evidence ?? []).map((e, i) => {
      const l = actionsOf(walkOf(e.walk)).find((x) => x.line === Number(e.line));
      if (i === 0) firstLine = l ?? null;
      if (!l) problems.push(`${f.id}: evidence line ${e.line} is not in ${e.walk}/actions.jsonl`);
      // the spot on that screenshot: the pressed element's box (viewport CSS pixels, as the screenshot is taken), only when
      // the press left the screen as it was (the box still points at the element), clipped to the screenshot
      const tb = l?.targetBox;
      const vw = l?.viewport?.width;
      const vh = l?.viewport?.height;
      let box = null;
      if (tb && l.screenChanged === false && l.screenshot && vw && vh) {
        const x = Math.max(0, tb.x);
        const y = Math.max(0, tb.y);
        const w = Math.min(vw, tb.x + tb.w) - x;
        const h = Math.min(vh, tb.y + tb.h) - y;
        if (w > 0 && h > 0) box = { x, y, w, h };
      }
      return { route: ROUTE_OF[f.route] ?? 'screen', run: walkRun.get(String(e.walk ?? '')) ?? 1, step: Number(e.line), shot: l?.screenshot ? `${e.walk}/${l.screenshot}` : null, ...(box ? { box } : {}), ...evidenceRealism(l), ...(f.kind === 'slow_response' && slowStep(l) ? { measured: slowStep(l).measured } : {}) };
    });
    if (minor && !evidence.some((e) => e.shot)) problems.push(`${f.id}: a minor finding needs the picture of the screen it is about`);
    if (f.kind === 'slow_response' && !(f.evidence ?? []).some((e) => slowStep(actionsOf(walkOf(e.walk)).find((x) => x.line === Number(e.line))))) problems.push(`${f.id}: slow_response needs a recorded time: an evidence line whose press took longer than people expect ("waited", with "beyond" above 0, in actions.jsonl)`);
    const words3 = { title: plain(f.title, 90, `${f.id}: title`), impact: plain(f.impact, 160, `${f.id}: impact`), change: plain(f.change, 200, `${f.id}: change`) };
    // its identity: the kind, the screen and the pressed control of the first evidence step, from the log (never the words)
    const anchor = anchorOf(wireKind(f.kind, kinds), firstLine);
    // "confirmed" is a count of walks, not a claim: evidence from two different walks
    const walksSeen = new Set((f.evidence ?? []).map((e) => String(e.walk ?? ''))).size;
    return { f, evidence, words3, anchor, walksSeen };
  });
  const now = new Date().toISOString();
  const result = {
    schema: RESULT_SCHEMA,
    product: String(summary.product ?? ''),
    site: String(summary.site ?? ''),
    startedAt: summary.startedAt ?? now,
    finishedAt: summary.finishedAt ?? now,
    model: plain(summary.model, 400, 'model') ?? 'Local job-check · model not reported',
    vision: true,
    runsPerRoute: Math.max(1, ...walkedJobs.flatMap((j) => [...new Set(j.runs.map((x) => slotKey(x.route, x.device ?? 'unknown')))].map((k) => j.runs.filter((x) => slotKey(x.route, x.device ?? 'unknown') === k).length))),
    plugin: pluginInfo(),
    // the build that was walked: the mark the first walk began on and the mark the last walk ended on
    ...(() => {
      const byStart = [...records].sort((a, b) => String(a.startedAt ?? '').localeCompare(String(b.startedAt ?? '')));
      const mark = byStart.find((w) => typeof w.build?.mark === 'string')?.build.mark;
      const markAtEnd = byStart.findLast((w) => typeof w.build?.markAtEnd === 'string')?.build.markAtEnd;
      return mark && markAtEnd ? { build: { mark, markAtEnd } } : {};
    })(),
    caps: { perJobUsd: 0, perRunUsd: 0 },
    costUsd: 0,
    notes: [...(summary.notes ?? []), 'Local job-check. See the run notes for the method and any independent review.'],
    jobs: walkedJobs,
    findings: findings.map(({ f, evidence, words3, anchor, walksSeen }) => ({ ...Object.fromEntries(Object.entries(words3).filter(([, v]) => v)), id: f.id, jobId: f.jobId, route: ROUTE_OF[f.route] ?? 'screen', kind: wireKind(f.kind, kinds), ...(severityOf(f.severity) === MINOR ? { minor: true } : {}), place: String(f.place ?? ''), words: String(f.words ?? ''), evidence, ...(anchor ? { anchor } : {}), certainty: f.certainty === 'confirmed' && walksSeen >= 2 ? 'confirmed' : 'seen once', runsSeen: Math.max(1, walksSeen), ...(f.coveredBy ? { coveredBy: { kind: f.coveredBy.kind, ...(f.coveredBy.control ? { control: String(f.coveredBy.control).slice(0, 60) } : {}), words: String(f.coveredBy.words).slice(0, 120) } } : {}) })),
  };
  const register = {
    schema: 'job-check-findings/1',
    product: result.product,
    findings: findings.map(({ f, evidence, words3, anchor }) => ({ ...Object.fromEntries(Object.entries(words3).filter(([, v]) => v)), id: f.id, jobId: f.jobId, route: f.route, kind: wireKind(f.kind, kinds), severity: wireSeverity(f.severity), ...(severityOf(f.severity) === MINOR ? { minor: true } : {}), evidence_strength: f.strength, place: f.place ?? '', words: f.words ?? '', evidence, ...(anchor ? { anchor } : {}), status: f.status ?? 'open', firstSeen: f.firstSeen ?? now.slice(0, 10), lastSeen: f.lastSeen ?? now.slice(0, 10), issue: f.issue ?? null })),
  };
  const keep = walkedJobs.some((j) => j.runs.some((r) => r.verdict !== 'could_not_tell')) || register.findings.length > 0;
  return { result, register, problems, keep, adjusted, secondWalk };
}

// ───────────────────────────── the upload manifest ─────────────────────────────

const SHOT_TYPE = (f) => (/\.png$/i.test(f) ? 'image/png' : /\.jpe?g$/i.test(f) ? 'image/jpeg' : null);

/** What an upload holds: the result, the jobs, the findings, the result's screenshots and (optionally) this run's replays. */
// The API counts UTF-16 units. A long word must not yield a 121-unit caption or half an emoji.
function frameCaption(value) {
  const clean = typeof value === 'string' ? value.replace(/\s+/g,' ').trim() : '';
  if (clean.length <= 120) return clean;
  const cut = clean.slice(0,120).replace(/[\uD800-\uDBFF]$/, '');
  return clean[120] === ' ' ? cut.trimEnd() : cut.replace(/\s+\S*$/, '').trimEnd();
}

export function manifestOf(run, { release, replays, recordings = false } = {}) {
  const result = readJson(path.join(run, 'job-check-result.json'));
  const findings = readJson(path.join(run, 'findings.json'));
  const inventory = readJson(path.join(run, 'inventory.json'));
  if (!result || !RESULT_SCHEMAS.includes(result.schema) || !findings || !inventory) return { error: 'no job-check-result.json, findings.json and inventory.json in the run: run "connect.mjs result" first' };
  const files = [];
  const add = (abs, rel, type, role) => {
    const b = fs.readFileSync(abs);
    if (!files.some((f) => f.path === rel)) files.push({ path: rel, sha256: sha(b), bytes: b.length, type, role });
  };
  // only the screenshots the result points at: never run.json, the action logs, writes, stops or ids
  const shots = new Set();
  for (const j of result.jobs) for (const r of j.runs) for (const st of r.steps) {
    // Directly assembled results go through the same normalization before preview and upload.
    if (typeof st.caption === 'string' && st.caption.length > 120) st.caption = frameCaption(st.caption);
    if (st.shot) shots.add(st.shot);
  }
  for (const f of result.findings) for (const e of f.evidence) if (e.shot) shots.add(e.shot);
  // lane 8's hook: both sides' frames of every handover in the run's stories go with it
  for (const p of framesOfStories(result.stories)) shots.add(p);
  for (const p of [...shots].sort()) {
    const abs = path.resolve(run, p);
    if (abs.startsWith(path.resolve(run) + path.sep) && fs.existsSync(abs) && SHOT_TYPE(p)) add(abs, p, SHOT_TYPE(p), 'shot');
  }
  if (recordings) {
    const root = fs.realpathSync(run);
    const used = new Set();
    for (const job of result.jobs) for (const attempt of job.runs) {
      const dirs = new Set(attempt.steps.filter(s=>s.shot).map(s=>path.dirname(s.shot)));
      if (dirs.size !== 1) continue;
      const rel = path.join([...dirs][0],'journey.rrweb.gz');
      const abs = path.resolve(root,rel);
      if (!abs.startsWith(root+path.sep) || !fs.existsSync(abs)) continue;
      if (fs.realpathSync(abs)!==abs || used.has(abs) || !fs.statSync(abs).isFile()) return {error:'Use one private recording folder per attempt, without links.'};
      if (fs.statSync(abs).size>2097152) return {error:'A recording exceeds 2 MiB. Keep it local and preview without --recordings.'};
      used.add(abs);
      add(abs,rel,'application/gzip','recording');
    }
    if (!used.size) return {error:'No recordings matched a walk with screenshots. Review the run or omit --recordings.'};
  }
  if (replays) {
    const routes = { screen: 'menus', help: 'help', assistant: 'assistant' };
    for (const j of result.jobs)
      for (const r of j.runs) {
        const name = `${j.id}-${routes[r.route] ?? r.route}.spec.mjs`;
        const abs = path.join(path.resolve(replays), name);
        if (fs.existsSync(abs) && fs.statSync(abs).size <= 64 * 1024) add(abs, `replays/${name}`, 'text/plain', 'replay');
      }
  }
  // each file once (the server refuses the same bytes twice), with the path the result cites ("J2/004.png"), so the
  // server can put each picture on its step. A step whose screenshot repeats an earlier one's bytes (an unchanged page)
  // cites the kept file: otherwise its picture is lost (21 Dec: three identical home-page frames, two shown as "No screenshot")
  const kept = new Map();
  for (const f of files) { const first = files.find((g) => g.sha256 === f.sha256); if (first !== f) kept.set(f.path, first.path); }
  if (kept.size) {
    const cite = (v) => { if (Array.isArray(v)) v.forEach(cite); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
      if (/^(shot|firstShot|stopShot)$/.test(k) && typeof x === 'string' && kept.has(x)) v[k] = kept.get(x); else cite(x); } };
    cite(result); cite(findings);
  }
  const manifest = { result, inventory, findings, files: files.filter((f, i) => files.findIndex((g) => g.sha256 === f.sha256) === i).map((f) => ({ sha256: f.sha256, bytes: f.bytes, type: f.type, role: f.role, path: f.path })), ...(release ? { release_label: String(release).slice(0, 80) } : {}) };
  const text = JSON.stringify(manifest);
  if (Buffer.byteLength(text) > MAX_MANIFEST) return { error: `the upload is ${Buffer.byteLength(text)} bytes, over 2 MB: send fewer jobs at a time` };
  return { manifest, files, sha: sha(text) };
}

// ───────────────────────────── commands ─────────────────────────────

const cmd = args[0];
const link = () => readJson(linkFile());
// Reference the existing sign-in, never copy its secret into a project or a second key store.
function mcpGrant() {
  const grant = readJson(process.env.REVEALWHY_CREDENTIALS_FILE || path.join(os.homedir(),'.config','revealwhy','credentials.json'));
  if (grant?.api_url !== DEFAULT_HOST || grant.via !== 'sign_in' || !grant.api_key ||
      !grant.project_id || !safeId(grant.project_id) || (grant.expires_at && Date.parse(grant.expires_at)<=Date.now())) return null;
  return grant;
}
function linkedKey(id) {
  const l = link();
  if (l?.source !== 'mcp') return readJson(keyFile(id));
  const g = mcpGrant();
  if (!g || l.host !== DEFAULT_HOST || l.productId !== id || g.project_id !== id ||
      (g.project_site && new URL(g.project_site).origin !== l.site)) return null;
  return {key:g.api_key,host:DEFAULT_HOST,site:l.site,productName:g.project_name || l.productName,
    expiresAt:g.expires_at ?? null,scopes:g.scopes ?? null};
}


// A read-only trigger for a locally reviewed multi-role adapter. Never return credentials.
export async function readRecheckImport({product,importId}, expectedVersion) {
  const local=link();
  if (!safeId(product)||!safeId(importId)||local?.productId!==product) throw Error('Wrong product or import');
  const stored=linkedKey(product);
  if(!stored?.key||checkHost(stored.host)!==DEFAULT_HOST||checkHost(local.host)!==DEFAULT_HOST)
    throw Error('Connect this product first');
  const base='/api/projects/'+product;
  const catalog=await call(DEFAULT_HOST,'GET',base+'/jobs',{token:stored.key});
  if(catalog.status!==200||catalog.data?.version!==expectedVersion)throw Error('Refresh the approved plan');
  const r=await call(DEFAULT_HOST,'GET',base+'/job-imports/'+importId,{token:stored.key});
  if(r.status!==200||r.data?.id!==importId)throw Error('Cannot read this check');
  return r.data;
}

if (!process.argv[1] || !fs.existsSync(process.argv[1]) || fs.realpathSync(process.argv[1]) !== fileURLToPath(import.meta.url)) {
  // Library import, no CLI side effects.
} else if (cmd === 'reuse') {
  const g=mcpGrant();
  if (!g) fail('No current RevealWhy MCP sign-in found in this profile. Check the original session before requesting access.');
  const id=g.project_id, host=DEFAULT_HOST, current=link();
  if ((current && (current.productId!==id || current.host!==host)) || (one('--project') && one('--project')!==id))
    fail('Different product. Use the approved project and a separate private folder.');
  const target=one('--run-site');
  if (!URL.canParse(target) || new URL(target).protocol!=='https:') fail('Provide the approved HTTPS website with --run-site.');
  const site=new URL(target).origin;
  // Older MCP releases saved the project ID but not its website or permissions.
  let verified=g.project_site;
  if (!verified) {
    const info=await call(host,'GET','/api/projects/'+id+'/tracking-snippet',{token:g.api_key,apiKeyHeader:true});
    if (info.status===200 && info.data?.projectId===id) verified=info.data.website;
  }
  if (!URL.canParse(verified) || new URL(verified).origin!==site) fail('Cannot confirm the approved website. Stop and check the product.');
  const list=await call(host,'GET','/api/projects/'+id+'/jobs',{token:g.api_key});
  if (list.status!==200 || !Array.isArray(list.data?.jobs)) fail('Cannot read the approved catalog. Check network and read access before reconnecting.');
  const productName=g.project_name || new URL(site).hostname;
  fs.mkdirSync(path.dirname(linkFile()),{recursive:true,mode:0o700});
  fs.writeFileSync(linkFile(),JSON.stringify({host,productId:id,productName,site,source:'mcp'}),{mode:0o600});
  out({ok:true,connected:true,productId:id,productName,journeys:list.data.jobs.length,...accessInfo(linkedKey(id))});
} else if (cmd === 'journeys') {
  const {connected}=await import('./connected.mjs');
  try {out(await connected({call,one,keyFile,link,repoDir,readJson,safeId,linkedKey}));}
  catch(e){fail(e.message);}
} else if (cmd === 'watch') {
  const l = link();
  const product=one('--product'), finding=one('--finding'), id=one('--import');
  if(!safeId(product) || product!==l?.productId || !safeId(id) || !safeId(finding) || !one('--spec'))
    fail('watch needs this folder’s --product, --import, --finding and --spec path to a local .watch.json');
  const stored=linkedKey(product);
  if(!stored?.key || checkHost(stored.host)!==checkHost(l.host)) fail('Connect this product on this machine first.');
  const {watch}=await import('./watch.mjs');
  try {
    await watch({product,finding,spec:path.resolve(one('--spec')),once:has('--once'),out,get:async()=>{
      const r=await call(checkHost(stored.host),'GET','/api/projects/'+product+'/job-imports/'+id,{token:stored.key});
      if(r.status!==200 || r.data?.id!==id) throw new Error('Cannot read this check');
      return r.data;
    }});
  } catch {fail('Could not read the approved replay plan or its linked check. Check the product, file and connection.');}
} else if (cmd === 'diff') {
  const read = (d) => readJson(path.join(path.resolve(d ?? ''), 'job-check-result.json'));
  const to = read(one('--run'));
  const from = read(one('--against'));
  if (!to || !from) fail('diff --run <this run> --against <an earlier run>: both need job-check-result.json (run "connect.mjs result" first)');
  const inventory = flag => readJson(path.join(path.resolve(one(flag)), 'inventory.json'));
  out({ ok: true, ...diffResults({...to, inventory:inventory('--run')}, {...from, inventory:inventory('--against')}) });
} else if (cmd === 'jobs') {
  // J3: the product's stored job list (job-list/1), pulled into this repository or pushed from it
  const sub = args[1];
  const l = readJson(linkFile(), null);
  if (!l?.productId) fail('this repository is not connected: run "connect.mjs start" first');
  const stored = linkedKey(l.productId);
  if (!stored?.key) fail('no key on this machine for this product: connect again');
  const base = `/api/projects/${l.productId}`;
  const jobsFile = () => path.join(repoDir(), '.job-check', 'jobs.json');
  if (sub === 'resume' || sub === 'remember') {
    if (!safeId(l.productId) || checkHost(stored.host)!==checkHost(l.host)) fail('Connect this product on this machine first.');
    const {brief,checkedDraft}=await import('./product-memory.mjs');
    const writing=sub==='remember';
    let json;
    if(writing){
      try { json=checkedDraft(readJson(path.resolve(one('--file')??'')),l.productId); }
      catch {fail('Use a reviewed memory draft for this product with the version returned by resume.');}
    }
    const r=await call(checkHost(stored.host),writing?'PUT':'GET',base+'/jobs/memory',{token:stored.key,json});
    if(r.status===409)fail('The plan changed. Resume again and review the new evidence before saving.');
    if(r.status===401||r.status===403)fail(writing?'An owner must grant write:jobs.':'This connection needs read:job_check.');
    if(writing && r.status===201)out({ok:true,version:r.data.version});
    else if(!writing && r.status===200 && r.data?.productId===l.productId && Array.isArray(r.data.entries))out({ok:true,...brief(r.data)});
    else fail('Memory unavailable or incompatible. Keep the current work local.',{status:r.status});
  } else if (sub === 'pull') {
    const r = await call(l.host, 'GET', `${base}/jobs`, { token: stored.key });
    if (r.status === 401 || r.status === 403) fail(`RevealWhy refused the key (${r.status}): connect again`);
    if (r.status !== 200 || !r.data) fail(`RevealWhy answered ${r.status}`);
    const { version = null, roles = [], jobs = [], visitorPatience } = r.data;
    if (version === null) { out({ ok: true, version: null, roles: 0, jobs: 0, say: 'no job list is stored for this product yet: push one' }); process.exit(0); }
    fs.mkdirSync(path.dirname(jobsFile()), { recursive: true });
    fs.writeFileSync(jobsFile(), JSON.stringify({ schema: 'job-list/1', roles, jobs, ...(visitorPatience ? { visitorPatience } : {}) }, null, 1));
    fs.writeFileSync(jobsVersionFile(), JSON.stringify({ productId: l.productId, version }, null, 1));
    out({ ok: true, version, roles: roles.length, jobs: jobs.length, file: jobsFile(),
      ...(!jobs.length ? { say: 'No runnable journeys. Restore a journey or add one in RevealWhy before checking.' } : {}) });
  } else if (sub === 'push') {
    const input = readJson(path.resolve(one('--jobs') ?? jobsFile()), null);
    if (!input) fail('no list: --jobs <jobs.json>');
    const { checkList } = await import('./jobs.mjs');
    const c = checkList(input);
    if (c.problems) fail('the list does not hold up (nothing was sent)', { problems: c.problems.slice(0, 50) });
    const jv = readJson(jobsVersionFile(), null);
    const baseVersion = jv && jv.productId === l.productId ? jv.version : null;
    const r = await call(l.host, 'PUT', `${base}/jobs`, { token: stored.key, json: { base_version: baseVersion, schema: c.list.schema, roles: c.list.roles, jobs: c.list.jobs, source: 'plugin' } });
    if (r.status === 409) fail(`the stored list moved on (version ${r.data?.current ?? '?'}; this repository has ${baseVersion ?? 'none'}): pull it, merge your changes, and push again`, { current: r.data?.current ?? null });
    if (r.status === 403) fail('this key may not store the job list (it lacks write:jobs): connect again and tick the job list box');
    if (r.status === 401) fail('RevealWhy refused the key: connect again');
    if (r.status === 400) fail('RevealWhy refused the list', { code: r.data?.code, path: r.data?.path, problems: r.data?.problems ?? [] });
    if (r.status !== 201 || !Number.isInteger(r.data?.version)) fail(`RevealWhy answered ${r.status}`);
    fs.mkdirSync(path.dirname(jobsVersionFile()), { recursive: true });
    fs.writeFileSync(jobsVersionFile(), JSON.stringify({ productId: l.productId, version: r.data.version }, null, 1));
    out({ ok: true, version: r.data.version, roles: c.list.roles.length, jobs: c.list.jobs.length });
  } else fail('usage: connect.mjs jobs pull | jobs push [--jobs <jobs.json>] | jobs resume | jobs remember --file <draft.json>');
} else if (cmd === 'result') {
  const run = path.resolve(one('--run') ?? '');
  const summary = readJson(path.resolve(one('--summary') ?? ''));
  if (!summary) fail('no summary: --summary <file>');
  const jobsFile = readJson(path.resolve(one('--jobs') ?? ''));
  if (!jobsFile || !Array.isArray(jobsFile.jobs)) fail('no jobs: --jobs <jobs.json>, jobs.yaml as JSON (with its jobs list)');
  const kinds = one('--kinds') ?? 'v2';
  if (!['v1', 'v2'].includes(kinds)) fail('--kinds is v2 (the default) or v1 (for a RevealWhy that does not read covered_action yet)');
  const { result, register, problems, keep, adjusted, secondWalk } = buildResult(run, summary, { kinds, listJobs: jobsFile.jobs });
  if (problems.length) fail('the summary does not hold up', { problems });
  // a not done that rests on one visitor's judgment waits for a second witness: nothing is written until then
  if (secondWalk.length) fail('a second walk is needed before this run can be saved: for each slot below start one more fresh visitor (a new driver, the same journey, route and device; tell it nothing of the first walk), add its route to the summary, and run result again', { secondWalk });
  // lane 8's hook: a run that walked a scenario with several parties carries each variant's story (journey-story/1)
  const stories = storiesOfRun(run);
  if (stories.length) result.stories = stories;
  fs.writeFileSync(path.join(run, 'job-check-result.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify(register, null, 1));
  fs.writeFileSync(path.join(run, 'inventory.json'), JSON.stringify(jobsFile, null, 1));
  // "adjusted" lists each verdict the driver's record did not support, with the reason: say them to the user as they are
  out({ ok: true, result: path.join(run, 'job-check-result.json'), findings: path.join(run, 'findings.json'), jobs: result.jobs.length, keep, ...(adjusted.length ? { adjusted } : {}) });
} else if (cmd === 'status') {
  const l = link();
  const id = l?.productId;
  const stored = id && safeId(id) ? linkedKey(id) : null;
  const access = accessInfo(stored?.host === l?.host ? stored : null);
  out({ ok: true, connected: !!stored?.key && stored.host === l?.host && !access.expired, linked: !!l,
    ...(!stored && mcpGrant() ? { mcpAvailable:true, next:'Use connect.mjs reuse --run-site <approved HTTPS origin> in a private folder before starting a new sign-in.' } : {}),
    productName:l?.productName, ...access, keyOnThisMachine: !!stored?.key,
    lastImport: readJson(importsFile(), {})?.[id]?.at(-1)?.importId ?? null });
} else if (cmd === 'start') {
  const host = checkHost(one('--host') ?? link()?.host ?? (process.env.REVEALWHY_HOST || DEFAULT_HOST));
  if (host===DEFAULT_HOST && mcpGrant() && !has('--reconnect'))
    fail('MCP is already signed in. Use connect.mjs reuse --run-site <approved HTTPS origin>. Only use --reconnect to explicitly switch or replace access.');
  const r = await call(host, 'POST', '/api/free/start', { json: { client: 'job-check', mode: 'sign_in', scopes: has('--journeys') ? ['read:job_check','run:tests','write:job_import'] : SCOPES } });
  if (r.status === 429 && Number.isSafeInteger(r.retryAfter) && r.retryAfter > 0) {
    fail(`Too many sign-in requests. Try again in ${r.retryAfter} seconds. Keep your existing product.`, { retryAfterSeconds: r.retryAfter });
  }
  if (r.status !== 201 || !r.data?.claim_code) fail(`RevealWhy did not start a sign-in (${r.status})`);
  let url = r.data.verify_url, requestedSite;
  try {
    const site = new URL(one('--run-site') ?? '');
    if (site.protocol === 'https:') requestedSite = site.origin;
    if (requestedSite) url += `${url.includes('?') ? '&' : '?'}site=${encodeURIComponent(site.origin)}`;
  } catch {
    /* no site to offer */
  }
  writeSecret(PENDING(), JSON.stringify({ host, requestedSite, journeys: has('--journeys'), claim: r.data.claim_code, interval: r.data.interval ?? 3, expiresAt: Date.now() + (r.data.expires_in ?? 600) * 1000 }));
  out({ say: `Open this address to approve access:\n\n${url}\n\nMatch code **${r.data.user_code}**. Paste the full address above into chat now, exactly as written, on its own line, never hidden behind link text, together with the code. Wait for the user before calling finish.`, ok:true, userCode:r.data.user_code, verifyUrl:url });
} else if (cmd === 'finish') {
  const p = readJson(PENDING());
  if (!p) fail('no sign-in started: run "connect.mjs start" first');
  const runSite = one('--run-site');
  if (!runSite && !p.journeys) fail('--run-site <the site this run walked> is needed, to check it is the same product');
  let a = null;
  let retries = 0;
  for (;;) {
    if (Date.now() > p.expiresAt) (fs.rmSync(PENDING(), { force: true }), fail('the code expired: start again'));
    const r = await call(p.host, 'POST', '/api/free/claim', { json: { claim_code: p.claim } }).catch(() => ({ status: 0 }));
    // Temporary outages do not invalidate the private claim. Never start a second request here.
    if (r.status === 0 || r.status === 429 || r.status >= 500) {
      const backoff = Math.min(60, 2 ** ++retries);
      const delay = Math.max(backoff, r.retryAfter || 0, r.data?.error === 'rate_limiter_unavailable' ? 60 : 0);
      await new Promise(resolve => setTimeout(resolve, Math.min(delay * 1000, Math.max(0, p.expiresAt - Date.now()))));
      continue;
    }
    retries = 0;
    if (r.status === 200 && r.data?.status === 'approved' && r.data.api_key) {
      a = r.data;
      break;
    }
    if (r.status !== 202) {
      fs.rmSync(PENDING(), { force: true });
      const why = { denied: 'the sign-in was refused', not_owner: 'only an owner of the product can connect it', expired: 'the code expired: start again', claimed: 'this code was already used: start again', too_many_keys: 'that product has too many keys: remove one in RevealWhy first' }[r.data?.status] ?? `RevealWhy answered ${r.status}`;
      fail(why);
    }
    await new Promise((res) => setTimeout(res, Math.min(10, Math.max(0.05, Number(process.env.JC_POLL_SECONDS || p.interval))) * 1000));
  }
  fs.rmSync(PENDING(), { force: true });
  const id = String(a.project_id);
  if (!safeId(id) || id.startsWith('_')) fail('RevealWhy answered with an unusable product id');
  if (p.journeys && p.requestedSite && (!URL.canParse(a.project_site) || new URL(a.project_site).origin !== p.requestedSite))
    fail('The approved website did not match the request. No key was saved. Revoke the grant in product Settings and reconnect the exact site.');
  writeSecret(keyFile(id), JSON.stringify({ host: p.host, key: a.api_key, productName: a.project_name ?? id, site: a.project_site ?? null, expiresAt: a.expires_at ?? null, scopes: a.scopes ?? [] }));
  const missing = (p.journeys ? ['read:job_check','run:tests','write:job_import'] : SCOPES).filter((x) => !(a.scopes ?? []).includes(x));
  const same = (() => {
    if(p.journeys && !runSite) return !!a.project_site;
    if (!a.project_site) return true; // the product was chosen for this run's site on the page itself
    try {
      return new URL(a.project_site).host === new URL(runSite).host;
    } catch {
      return false;
    }
  })();
  if (!same && !has('--confirm-site')) {
    out({ ok: false, ask: true, productId: id, why: `"${a.project_name}" is set up for ${a.project_site}, but this run walked ${runSite}. Ask the user: is this the same product (a staging copy)? Only if yes: connect.mjs link --product ${id} --run-site ${runSite} --confirm-site. Nothing is linked yet.` });
    process.exit(3);
  }
  fs.mkdirSync(path.dirname(linkFile()), { recursive: true });
  fs.writeFileSync(linkFile(), JSON.stringify({ host: p.host, productId: id, productName: a.project_name ?? id }, null, 1) + '\n');
  // G31c: who approved, masked by the server ("o***@acme.example"), said next to the product so the user can tell it was them
  const approvedAs = typeof a.approved_as === 'string' && a.approved_as.trim() ? a.approved_as.trim().slice(0, 120) : null;
  out({ ok: true, linked: linkFile(), productId: id, productName: a.project_name ?? id, ...(approvedAs ? { approvedAs } : {}), say: `Connected to "${a.project_name ?? id}"${approvedAs ? `. Approved by ${approvedAs}` : ''}.`, ...accessInfo(readJson(keyFile(id))), ...(missing.length ? { scopesNotGiven: missing } : {}) });
} else if (cmd === 'link') {
  // after the site question: link this repository to a product whose key this machine already holds
  const id = String(one('--product') ?? '');
  const k = safeId(id) ? readJson(keyFile(id)) : null;
  if (!k) fail(`this machine holds no key for ${id}: connect first`);
  if (k.site && one('--run-site') && new URL(k.site).host !== new URL(one('--run-site')).host && !has('--confirm-site')) fail('the product is set up for another site: only with the user\u2019s yes (--confirm-site)');
  fs.mkdirSync(path.dirname(linkFile()), { recursive: true });
  fs.writeFileSync(linkFile(), JSON.stringify({ host: k.host, productId: id, productName: k.productName }, null, 1) + '\n');
  out({ ok: true, linked: linkFile(), productId: id, productName: k.productName });
} else if (cmd === 'preview' || cmd === 'upload') {
  const run = path.resolve(one('--run') ?? '');
  const l = link();
  const stored = l && safeId(l.productId) ? linkedKey(l.productId) : null;
  const offline = !stored?.key;
  if (offline && cmd !== 'preview') fail('Connect this product first and preview again before uploading.');
  if (!offline && checkHost(stored.host) !== checkHost(l.host)) fail('The key and product are on different RevealWhy hosts.');
  const m = manifestOf(run, { release: one('--release'), replays: one('--replays'), recordings: has('--recordings') });
  if (m.error) fail(m.error);
  if (l?.source==='mcp' && !offline && new URL(m.manifest.result.site).origin!==stored.site)
    fail('The result website does not match the MCP connection.');
  if (cmd==='upload' && Array.isArray(stored?.scopes) && !stored.scopes.includes('write:job_import'))
    fail('Saving was not granted. Keep the results locally and ask the owner before requesting more access.');
  // A folder configured for one staging site must never forward another site's screenshots.
  const { readProduct } = await import('./product.mjs');
  const profile = readProduct(repoDir());
  if (!profile.missing) {
    if (profile.problems.length) fail('Review this folder’s product settings before sharing results.');
    let origin;
    try { origin = new URL(m.manifest.result.site).origin; } catch { fail('The result needs its site URL.'); }
    if (origin !== new URL(profile.product.site).origin) fail('This result is for a different site. Open its own product folder.');
  }
  const previewFile = path.join(run, 'upload-preview.json');
  if (cmd === 'preview') {
    const byType = {};
    for (const i of m.files) byType[i.role] = { count: (byType[i.role]?.count ?? 0) + 1, bytes: (byType[i.role]?.bytes ?? 0) + i.bytes };
    const shown = {
      to: offline ? 'Offline · no destination' : `${l.productName} (${l.host})`,
      jobs: m.manifest.result.jobs.map((j) => `${j.id} ${j.verdict}`),
      ...(m.manifest.result.stories?.length ? { stories: m.manifest.result.stories.map((s) => `${s.scenario?.id ?? 'scenario'} / ${s.variant?.id ?? 'default'}: ${s.state}`) } : {}),
      findings: m.manifest.result.findings.length,
      files: byType,
      totalBytes: m.files.reduce((s, i) => s + i.bytes, 0),
      note: byType.recording
        ? 'Includes browser recordings with page text and interactions. Review each recording and any screenshots for private information before sharing.'
        : byType.shot
        ? 'Review screenshots for private information before uploading.'
        : byType.replay
          ? 'Includes replay files without screenshots. Review the files and report text before uploading.'
          : 'Text only. Includes the job list, results and findings. Review them before uploading.',
      ...(m.manifest.release_label ? { release: m.manifest.release_label } : {}),
    };
    if (offline) {
      out({ ok: true, preview: shown, next: 'Connect and preview again to upload. Nothing was sent.' });
    } else {
    fs.writeFileSync(previewFile, JSON.stringify({ sha: m.sha, productId: l.productId, shown, files: m.files }, null, 1));
    out({ ok: true, preview: shown, file: previewFile, next: 'For a requested connected test with saving enabled, inspect the files and save automatically. Respect local-only and manual review choices. For the same approved product and site use: connect.mjs upload --run <run> --yes' });
    }
  } else {
    if (!has('--yes')) fail('Use --yes after checking the preview and existing saving permission for this product.');
    const pv = readJson(previewFile);
    if (!pv) fail('no preview of this run: run "connect.mjs preview" and show it to the user first');
    if (pv.sha !== m.sha || pv.productId !== l.productId) fail('the run (or the product) changed since its preview: preview it again and ask again');
    const base = `/api/projects/${l.productId}`;
    const jv = readJson(jobsVersionFile(), null);
    const manifest = jv && jv.productId === l.productId && Number.isInteger(jv.version) && jv.version >= 1 ? { ...m.manifest, jobs_version: jv.version } : m.manifest;
    const r = await call(l.host, 'POST', `${base}/job-import`, { token: stored.key, json: manifest });
    if (r.status === 429) fail(r.data?.error ?? 'RevealWhy has reached its daily ceiling of saved runs for this product: the run is kept here, send it again later');
    if (r.status === 400) fail(`RevealWhy refused the run: ${r.data?.code ?? 'invalid'}${r.data?.path ? ` at ${r.data.path}` : ''}`);
    if (r.status === 401) fail('RevealWhy rejected this connection. Keep the results locally and confirm the original account before renewing.');
    if (r.status === 403) fail('RevealWhy refused this upload. Check saving permission for this product. Do not request a second upload key.');
    if (r.status !== 200 && r.status !== 201) fail(`RevealWhy did not take the run (${r.status})`);
    const { import_id: importId, release_no: releaseNo = null, missing = [], url: checkRel = null, jobs: jobRels = [] } = r.data ?? {};
    if (!safeId(importId)) fail('RevealWhy answered with an unusable import id');
    let sent = 0;
    for (const h of missing) {
      const inv = m.files.find((i) => i.sha256 === h);
      if (!inv) continue; // the server can only ask for files the manifest listed
      const src = inv.role === 'replay' ? path.join(path.resolve(one('--replays')), path.basename(inv.path)) : path.resolve(run, inv.path);
      const body = fs.readFileSync(src);
      if (sha(body) !== inv.sha256) fail('A file changed after preview. Preview again before sending.');
      const p = await call(l.host, 'PUT', `${base}/job-import/${importId}/files/${h}`, { token: stored.key, body, type: inv.type });
      if (p.status !== 200 && p.status !== 201 && p.status !== 204) fail(`a file was not taken (${p.status}); the run was imported without it`, { importId });
      sent += 1;
    }
    const all = readJson(importsFile(), {});
    const before = all[l.productId]?.filter((x) => x.importId !== importId).at(-1)?.importId ?? null;
    if (!all[l.productId]?.some((x) => x.importId === importId)) (all[l.productId] ??= []).push({ importId, releaseNo, at: new Date().toISOString(), run: path.basename(run), ...(m.manifest.release_label ? { release: m.manifest.release_label } : {}) });
    fs.writeFileSync(importsFile(), JSON.stringify(all, null, 1));
    let diff = null;
    if (before) {
      const d = await call(l.host, 'GET', `${base}/job-check/diff?import=${encodeURIComponent(importId)}&against=${encodeURIComponent(before)}`, { token: stored.key });
      diff = d.status === 200 ? d.data : { unavailable: d.status };
    }
    fs.rmSync(previewFile, { force: true });
    // G15: each job's own page (its permalink in this check), else the check's page. G33: the server gives each link on
    // the app's origin (my.revealwhy.com), never its API host; an older server gave paths, taken on the connected host
    const onApp = (u) => {
      if (typeof u !== 'string' || !/^https:\/\//i.test(u)) return null;
      try { return new URL(u).toString(); } catch { return null; }
    };
    const onHost = (rel) => {
      if (typeof rel !== 'string' || !rel.startsWith('/') || rel.startsWith('//')) return null;
      try {
        const u = new URL(rel, l.host);
        return u.origin === new URL(l.host).origin ? u.toString() : null;
      } catch {
        return null;
      }
    };
    const appCheck = onApp(checkRel);
    const checkPage = appCheck ?? onHost(checkRel) ?? onHost(`/p/${encodeURIComponent(l.productId)}/connected/${encodeURIComponent(importId)}`);
    const jobUrl = new Map((Array.isArray(jobRels) ? jobRels : []).filter((j) => j && typeof j.id === 'string').map((j) => [j.id, onApp(j.url) ?? onHost(j.url)]));
    const links = { check: checkPage, jobs: (m.manifest.result?.jobs ?? []).map((j) => ({ id: j.id, url: jobUrl.get(j.id) ?? checkPage, ...(jobUrl.get(j.id) ? {} : { fallback: 'the check page' }) })) };
    // the check is stored, and its journeys may not be: said as it is, never as a full success (a server that says nothing: today's)
    const j = r.data.journeys;
    const partly = j && j.saved === false;
    if (partly) process.exitCode = 1;
    out({ ok: !partly, ...(partly ? { saved: true, code: String(j.code ?? 'journeys_not_saved'), why: `${String(j.message ?? 'The check was saved, but its journeys were not updated.')} Do not send the run again for this.` } : {}), importId, releaseNo, again: r.status === 200, filesSent: sent, filesAlreadyThere: m.manifest.files.length - sent, diff, product: l.productName ?? l.productId, links, where: `in RevealWhy, under ${l.productName ?? 'your product'}: each job's verdict, its steps and screenshots, and the findings (${checkPage ?? 'the product page'})` });
  }
} else {
  fail('usage: node connect.mjs result|diff|jobs|status|start|finish|link|preview|upload (see the top of this file)');
}
