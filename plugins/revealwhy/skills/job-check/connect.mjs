#!/usr/bin/env node
/**
 * job-check ⇄ RevealWhy (optional; nothing here runs unless the user asks to connect or to send a run).
 *
 *   node connect.mjs result  --run <run folder> --summary <summary.json> --jobs <jobs.json>
 *        Writes into the run: job-check-result.json (job-check-result/1, vendor/job-check-result.ts), findings.json and
 *        inventory.json (jobs.yaml as JSON). Local only: no network. Prints {result, findings, jobs, keep}; "keep" says
 *        whether the run has something to keep.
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
 *   POST /api/free/claim {claim_code}   (every interval s)                    → 202 pending | 200 {status:"approved", api_key, project_id,
 *        project_name, project_site?, expires_at, scopes} | 403 denied/not_owner | 410 expired/claimed | 409 too_many_keys | 404 | 400
 *   POST /api/projects/:id/job-import {result, inventory, findings, files:[{sha256,bytes,type,role}], release_label?} (≤ 2 MB)
 *        → 201 {import_id, release_no, missing} | 200 (the same result again) | 429 {code:"import_limit"} | 400 {code, path}
 *   PUT  /api/projects/:id/job-import/:importId/files/:sha256   raw bytes   → 204 | 400
 *   GET  /api/projects/:id/job-check/diff?import=<id>&against=<id>          → per job fixed|newly_broken|still_broken|still_done|cannot_compare
 * The claim code is sent only to /api/free/claim and never printed. Every call goes only to the linked host, over https
 * (http only for 127.0.0.1 / localhost), never through a redirect. A key is never printed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

/** The RevealWhy address. Single placeholder, like the README's PUBLIC_REPO: replace once the public host is fixed. */
// the RevealWhy API (the same host as the revealwhy plugin's MCP server); REVEALWHY_HOST or --host overrides it
export const DEFAULT_HOST = 'https://beta.revealwhy.com';
export const SCOPES = ['read:attention', 'write:job_import', 'read:job_check'];
export const RESULT_SCHEMA = 'job-check-result/1';
export const FINDING_KINDS = ['hidden_way', 'misread_word', 'dead_end', 'permission_dead_end', 'no_effect', 'route_disagrees', 'assistant_off_task', 'contradicting_status'];
export const STRENGTHS = ['measured', 'accessibility_tree', 'before_after', 'visual'];
/** findings.md's severities ("blocks the job" …), on the wire as RevealWhy's words. */
export const SEVERITIES = ['blocks_the_job', 'hidden_way', 'misread', 'extra_steps'];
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
const linkFile = () => path.join(repoDir(), '.job-check', 'revealwhy.json');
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
async function call(host, method, p, { token, json, body, type } = {}) {
  const r = await fetch(new URL(p, host), {
    method,
    redirect: 'error', // a key never follows a redirect elsewhere
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(json !== undefined ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) },
    body: json !== undefined ? JSON.stringify(json) : body,
  });
  const text = await r.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { text: text.slice(0, 200) };
  }
  return { status: r.status, data };
}

// ───────────────────────────── the result (local) ─────────────────────────────

const VERDICT_OF = { done: 'done', 'done with a struggle': 'done_with_struggle', 'not done': 'not_done', could_not_tell: 'could_not_tell', 'could not tell': 'could_not_tell', 'reached the send step': 'could_not_tell', 'skipped (budget)': 'could_not_tell' };
const ROUTE_OF = { menus: 'screen', screen: 'screen', help: 'help', assistant: 'assistant' };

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
 *   jobs: [{ id, role, goal, critical?, routes: [{ route: "menus"|"help"|"assistant", walk: "<folder under the run>",
 *            verdict: "done"|"done with a struggle"|"reached the send step"|"not done"|"could_not_tell"|"skipped (budget)",
 *            why, cite: [log lines], struggle?: [..], visitorSaid?, wordsNotUnderstood?: [..],
 *            lostAt?: { line, control } }], routesNotRun?: [{ route, why }] }],
 *   findings: [{ id, jobId, route, kind (FINDING_KINDS), severity ("blocks the job"|"hidden way"|"misread"|"extra steps"), strength (STRENGTHS), place, words,
 *                evidence: [{ walk, line }], certainty?: "seen once"|"confirmed", status?, firstSeen?, lastSeen?, issue? }] }
 */
export function buildResult(run, summary) {
  const problems = [];
  const walkOf = (w) => {
    const d = path.resolve(run, String(w ?? ''));
    if (!d.startsWith(path.resolve(run) + path.sep)) problems.push(`walk "${w}" is not inside the run folder`);
    return d;
  };
  const jobs = (summary.jobs ?? []).map((j) => {
    if (!safeId(j.id)) problems.push(`job id "${j.id}"`);
    const runs = (j.routes ?? []).map((r) => {
      const route = ROUTE_OF[r.route];
      const verdict = VERDICT_OF[r.verdict];
      if (!route) problems.push(`${j.id}: route "${r.route}"`);
      if (!verdict) problems.push(`${j.id}: verdict "${r.verdict}"`);
      const cite = (r.cite ?? []).map(Number);
      if (!cite.length) problems.push(`${j.id} ${r.route}: the verdict cites no action-log line`);
      const dir = walkOf(r.walk);
      const lines = actionsOf(dir);
      for (const c of cite) if (!lines.some((l) => l.line === c)) problems.push(`${j.id} ${r.route}: cited line ${c} is not in ${r.walk}/actions.jsonl`);
      const steps = lines
        .filter((l) => !['start', 'stop'].includes(l.action))
        .map((l, i, all) => ({ n: l.line, verb: l.action, control: l.name ?? l.label ?? null, page: l.screen ?? '', pageName: l.title ?? null, shot: l.screenshot ? `${r.walk}/${l.screenshot}` : null, why: '', expected: '', changed: i === 0 ? true : (all[i - 1].screen !== l.screen || all[i - 1].screenshot !== l.screenshot), refused: l.result === 'refused' || l.result === 'stopped by our guard' ? l.why ?? l.result : null }));
      const why = r.verdict === 'reached the send step' ? 'We stopped before the final send (sending is off on this site).' : r.verdict === 'skipped (budget)' ? 'Not walked: this run\u2019s budget ran out first.' : String(r.why ?? '');
      const shots = steps.filter((s) => s.shot);
      return {
        route,
        run: 1,
        verdict,
        // could_not_tell in job-check is always ours: our guard, our budget, our look-only rule or a known limit
        ...(verdict === 'could_not_tell' ? { ours: true } : {}),
        why,
        struggle: r.struggle ?? [],
        steps,
        lostAt: r.lostAt ? { page: lines.find((l) => l.line === r.lostAt.line)?.screen ?? '', control: r.lostAt.control ?? null, step: Number(r.lostAt.line) } : null,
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
    const jv = jobVerdict(runs);
    return { id: j.id, side: String(j.role ?? ''), goal: String(j.goal ?? ''), verdict: jv.verdict, why: jv.why, runs, routesNotRun: (j.routesNotRun ?? []).map((x) => ({ route: ROUTE_OF[x.route] ?? x.route, why: x.why })), costUsd: 0 };
  });
  const findings = (summary.findings ?? []).map((f) => {
    if (!FINDING_KINDS.includes(f.kind)) problems.push(`${f.id}: kind "${f.kind}" (one of ${FINDING_KINDS.join(', ')})`);
    if (!SEVERITIES.includes(severityOf(f.severity))) problems.push(`${f.id}: severity "${f.severity}" (one of blocks the job, hidden way, misread, extra steps)`);
    if (!STRENGTHS.includes(f.strength)) problems.push(`${f.id}: strength "${f.strength}" (one of ${STRENGTHS.join(', ')})`);
    if (!(f.evidence ?? []).length) problems.push(`${f.id}: no evidence`);
    const evidence = (f.evidence ?? []).map((e) => {
      const l = actionsOf(walkOf(e.walk)).find((x) => x.line === Number(e.line));
      if (!l) problems.push(`${f.id}: evidence line ${e.line} is not in ${e.walk}/actions.jsonl`);
      return { route: ROUTE_OF[f.route] ?? 'screen', run: 1, step: Number(e.line), shot: l?.screenshot ? `${e.walk}/${l.screenshot}` : null };
    });
    return { f, evidence };
  });
  const now = new Date().toISOString();
  const result = {
    schema: RESULT_SCHEMA,
    product: String(summary.product ?? ''),
    site: String(summary.site ?? ''),
    startedAt: summary.startedAt ?? now,
    finishedAt: summary.finishedAt ?? now,
    model: 'the user’s own Claude Code session (job-check plugin)',
    vision: true,
    runsPerRoute: 1,
    caps: { perJobUsd: 0, perRunUsd: 0 },
    costUsd: 0,
    notes: [...(summary.notes ?? []), 'Walked by job-check (local, free): one blind visitor per route; verdicts checked against the action log; findings kept by a fresh verifier.'],
    jobs,
    findings: findings.map(({ f, evidence }) => ({ id: f.id, jobId: f.jobId, route: ROUTE_OF[f.route] ?? 'screen', kind: f.kind, place: String(f.place ?? ''), words: String(f.words ?? ''), evidence, certainty: f.certainty === 'confirmed' ? 'confirmed' : 'seen once', runsSeen: 1 })),
  };
  const register = {
    schema: 'job-check-findings/1',
    product: result.product,
    findings: findings.map(({ f, evidence }) => ({ id: f.id, jobId: f.jobId, route: f.route, kind: f.kind, severity: severityOf(f.severity), evidence_strength: f.strength, place: f.place ?? '', words: f.words ?? '', evidence, status: f.status ?? 'open', firstSeen: f.firstSeen ?? now.slice(0, 10), lastSeen: f.lastSeen ?? now.slice(0, 10), issue: f.issue ?? null })),
  };
  const keep = jobs.some((j) => j.runs.some((r) => r.verdict !== 'could_not_tell')) || register.findings.length > 0;
  return { result, register, problems, keep };
}

// ───────────────────────────── the upload manifest ─────────────────────────────

const SHOT_TYPE = (f) => (/\.png$/i.test(f) ? 'image/png' : /\.jpe?g$/i.test(f) ? 'image/jpeg' : null);

/** What an upload holds: the result, the jobs, the findings, the result's screenshots and (optionally) this run's replays. */
export function manifestOf(run, { release, replays } = {}) {
  const result = readJson(path.join(run, 'job-check-result.json'));
  const findings = readJson(path.join(run, 'findings.json'));
  const inventory = readJson(path.join(run, 'inventory.json'));
  if (!result || result.schema !== RESULT_SCHEMA || !findings || !inventory) return { error: 'no job-check-result.json, findings.json and inventory.json in the run: run "connect.mjs result" first' };
  const files = [];
  const add = (abs, rel, type, role) => {
    const b = fs.readFileSync(abs);
    if (!files.some((f) => f.path === rel)) files.push({ path: rel, sha256: sha(b), bytes: b.length, type, role });
  };
  // only the screenshots the result points at: never run.json, the action logs, writes, stops or ids
  const shots = new Set();
  for (const j of result.jobs) for (const r of j.runs) for (const st of r.steps) if (st.shot) shots.add(st.shot);
  for (const f of result.findings) for (const e of f.evidence) if (e.shot) shots.add(e.shot);
  for (const p of [...shots].sort()) {
    const abs = path.resolve(run, p);
    if (abs.startsWith(path.resolve(run) + path.sep) && fs.existsSync(abs) && SHOT_TYPE(p)) add(abs, p, SHOT_TYPE(p), 'shot');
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
  // server can put each picture on its step
  const manifest = { result, inventory, findings, files: files.filter((f, i) => files.findIndex((g) => g.sha256 === f.sha256) === i).map((f) => ({ sha256: f.sha256, bytes: f.bytes, type: f.type, role: f.role, path: f.path })), ...(release ? { release_label: String(release).slice(0, 80) } : {}) };
  const text = JSON.stringify(manifest);
  if (Buffer.byteLength(text) > MAX_MANIFEST) return { error: `the upload is ${Buffer.byteLength(text)} bytes, over 2 MB: send fewer jobs at a time` };
  return { manifest, files, sha: sha(text) };
}

// ───────────────────────────── commands ─────────────────────────────

const cmd = args[0];
const link = () => readJson(linkFile());

if (cmd === 'result') {
  const run = path.resolve(one('--run') ?? '');
  const summary = readJson(path.resolve(one('--summary') ?? ''));
  if (!summary) fail('no summary: --summary <file>');
  const jobsFile = readJson(path.resolve(one('--jobs') ?? ''));
  if (!jobsFile || !Array.isArray(jobsFile.jobs)) fail('no jobs: --jobs <jobs.json>, jobs.yaml as JSON (with its jobs list)');
  const { result, register, problems, keep } = buildResult(run, summary);
  if (problems.length) fail('the summary does not hold up', { problems });
  fs.writeFileSync(path.join(run, 'job-check-result.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify(register, null, 1));
  fs.writeFileSync(path.join(run, 'inventory.json'), JSON.stringify(jobsFile, null, 1));
  out({ ok: true, result: path.join(run, 'job-check-result.json'), findings: path.join(run, 'findings.json'), jobs: result.jobs.length, keep });
} else if (cmd === 'status') {
  const l = link();
  const id = l?.productId;
  out({ ok: true, connected: !!l && safeId(id) && fs.existsSync(keyFile(id)), linked: !!l, ...(l ? { productName: l.productName } : {}), keyOnThisMachine: !!id && safeId(id) && fs.existsSync(keyFile(id)), lastImport: readJson(importsFile(), {})?.[id]?.at(-1)?.importId ?? null });
} else if (cmd === 'start') {
  const host = checkHost(one('--host') ?? link()?.host ?? (process.env.REVEALWHY_HOST || DEFAULT_HOST));
  const r = await call(host, 'POST', '/api/free/start', { json: { client: 'job-check', mode: 'sign_in', scopes: SCOPES } });
  if (r.status !== 201 || !r.data?.claim_code) fail(`RevealWhy did not start a sign-in (${r.status})`);
  writeSecret(PENDING(), JSON.stringify({ host, claim: r.data.claim_code, interval: r.data.interval ?? 3, expiresAt: Date.now() + (r.data.expires_in ?? 600) * 1000 }));
  let url = r.data.verify_url;
  try {
    const site = new URL(one('--run-site') ?? '');
    if (site.protocol === 'https:') url += `${url.includes('?') ? '&' : '?'}site=${encodeURIComponent(site.origin)}`;
  } catch {
    /* no site to offer */
  }
  out({ ok: true, userCode: r.data.user_code, verifyUrl: url, say: `Open ${url} in your browser, sign in, enter ${r.data.user_code}, pick the product and tick the boxes (the upload box only within 5 minutes). Then tell me.` });
} else if (cmd === 'finish') {
  const p = readJson(PENDING());
  if (!p) fail('no sign-in started: run "connect.mjs start" first');
  const runSite = one('--run-site');
  if (!runSite) fail('--run-site <the site this run walked> is needed, to check it is the same product');
  let a = null;
  for (;;) {
    if (Date.now() > p.expiresAt) (fs.rmSync(PENDING(), { force: true }), fail('the code expired: start again'));
    const r = await call(p.host, 'POST', '/api/free/claim', { json: { claim_code: p.claim } });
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
  writeSecret(keyFile(id), JSON.stringify({ host: p.host, key: a.api_key, productName: a.project_name ?? id, site: a.project_site ?? null, expiresAt: a.expires_at ?? null, scopes: a.scopes ?? [] }));
  const missing = SCOPES.filter((x) => !(a.scopes ?? SCOPES).includes(x));
  const same = (() => {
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
  out({ ok: true, linked: linkFile(), productId: id, productName: a.project_name ?? id, expiresAt: a.expires_at ?? null, ...(missing.length ? { scopesNotGiven: missing } : {}) });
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
  if (!l || !safeId(l.productId)) fail('this repository is not connected to RevealWhy ("/job-check connect")');
  const stored = readJson(keyFile(l.productId));
  if (!stored?.key) fail(`this machine holds no key for ${l.productName}: connect again to join it`);
  if (checkHost(stored.host) !== checkHost(l.host)) fail('the key on this machine is for another RevealWhy address than this repository’s link');
  const m = manifestOf(run, { release: one('--release'), replays: one('--replays') });
  if (m.error) fail(m.error);
  const previewFile = path.join(run, 'upload-preview.json');
  if (cmd === 'preview') {
    const byType = {};
    for (const i of m.files) byType[i.role] = { count: (byType[i.role]?.count ?? 0) + 1, bytes: (byType[i.role]?.bytes ?? 0) + i.bytes };
    const shown = {
      to: `${l.productName} (${l.host})`,
      jobs: m.manifest.result.jobs.map((j) => `${j.id} ${j.verdict}`),
      findings: m.manifest.result.findings.length,
      files: byType,
      totalBytes: m.files.reduce((s, i) => s + i.bytes, 0),
      note: 'Screenshots show whatever was on the screen. The test account is blurred in them; nothing else is changed.',
      ...(m.manifest.release_label ? { release: m.manifest.release_label } : {}),
    };
    fs.writeFileSync(previewFile, JSON.stringify({ sha: m.sha, productId: l.productId, shown, files: m.files }, null, 1));
    out({ ok: true, preview: shown, file: previewFile, next: 'Show this to the user. Only if they say yes: connect.mjs upload --run <run> --yes' });
  } else {
    if (!has('--yes')) fail('nothing is sent without the user’s yes (--yes), after they have seen the preview');
    const pv = readJson(previewFile);
    if (!pv) fail('no preview of this run: run "connect.mjs preview" and show it to the user first');
    if (pv.sha !== m.sha || pv.productId !== l.productId) fail('the run (or the product) changed since its preview: preview it again and ask again');
    const base = `/api/projects/${l.productId}`;
    const r = await call(l.host, 'POST', `${base}/job-import`, { token: stored.key, json: m.manifest });
    if (r.status === 429) fail('RevealWhy takes 20 runs per product per day: send this one tomorrow');
    if (r.status === 400) fail(`RevealWhy refused the run: ${r.data?.code ?? 'invalid'}${r.data?.path ? ` at ${r.data.path}` : ''}`);
    if (r.status === 401 || r.status === 403) fail(`RevealWhy refused the key (${r.status}): it may have expired (90 days) or lack the upload scope. Connect again.`);
    if (r.status !== 200 && r.status !== 201) fail(`RevealWhy did not take the run (${r.status})`);
    const { import_id: importId, release_no: releaseNo = null, missing = [] } = r.data ?? {};
    if (!safeId(importId)) fail('RevealWhy answered with an unusable import id');
    let sent = 0;
    for (const h of missing) {
      const inv = m.files.find((i) => i.sha256 === h);
      if (!inv) continue; // the server can only ask for files the manifest listed
      const src = inv.role === 'replay' ? path.join(path.resolve(one('--replays')), path.basename(inv.path)) : path.resolve(run, inv.path);
      const p = await call(l.host, 'PUT', `${base}/job-import/${importId}/files/${h}`, { token: stored.key, body: fs.readFileSync(src), type: inv.type });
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
    out({ ok: true, importId, releaseNo, again: r.status === 200, filesSent: sent, filesAlreadyThere: m.manifest.files.length - sent, diff, product: l.productName ?? l.productId, where: `in RevealWhy, under ${l.productName ?? 'your product'}: each job's verdict, its steps and screenshots, and the findings` });
  }
} else {
  fail('usage: node connect.mjs result|status|start|finish|link|preview|upload (see the top of this file)');
}
