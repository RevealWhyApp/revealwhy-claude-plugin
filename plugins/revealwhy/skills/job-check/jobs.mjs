#!/usr/bin/env node
/**
 * job-check's job list (paste your journeys): the jobs as one list, in the shape the RevealWhy server stores
 * ("job-list/1", agreed with Engine on 12 Dec; the server's rules are mirrored here line for line).
 *
 *   node jobs.mjs check --jobs <jobs.json>   is the list well formed? Prints the stored shape (job-list/1), or the
 *                                            problems as {code, path}. Local-only keys (a role's account_file, a job's
 *                                            steps_seen and last_check, the file's product, sites and dimensions) are
 *                                            kept out of the stored shape; any other unknown key is refused.
 *   node jobs.mjs plan  --jobs <jobs.json>   adds each job's limits (what the five rules will stop, from its own words,
 *                                            before any walk) and prints the ONE table the skill shows for a single yes:
 *                                            job · role · goal · success words · devices · hands over · limits.
 *
 * jobs.json is jobs.yaml as JSON: { product?, roles: [{id, who, account_file?}], jobs: [{id, role, goal (or job), …}] }.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIST_SCHEMA = 'job-list/1';
const ROLE_ID = /^[a-z0-9_-]{1,64}$/;
const JOB_ID = /^[A-Za-z0-9_-]{1,16}$/;
const DEVICES = ['computer', 'phone', 'tablet'];
const GIVES = ['link', 'record', 'invite', 'text'];
const RULES = ['pay', 'send', 'sales', 'credential', 'not_own'];
const SOURCES = ['pasted', 'drafted'];
const EVIDENCE = ['product', 'docs', 'owner', 'code', 'assumed'];
const JOB_KEYS = ['id', 'role', 'goal', 'job', 'done_when', 'variants', 'critical', 'account_stage', 'needs_existing', 'devices', 'chain', 'collaborators', 'constraints', 'limits', 'source', 'evidence', 'archived'];
// local only: kept in jobs.yaml, never in the stored list
const JOB_LOCAL = ['steps_seen', 'last_check'];
const ROLE_LOCAL = ['account_file'];
const TOP_LOCAL = ['product', 'sites', 'dimensions', 'schema', 'visitorPatience']; // the last: the product's setting, pulled with the list, never pushed

const str = (v) => (typeof v === 'string' ? v.trim() : null);

/** The list in the stored shape, or its problems ({code, path}); the server's rules. */
export function checkList(input) {
  const problems = [];
  const bad = (code, p) => problems.push({ code, path: p });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { problems: [{ code: 'not_an_object', path: '' }] };
  for (const k of Object.keys(input)) if (!['roles', 'jobs', ...TOP_LOCAL].includes(k)) bad('unknown_key', k);
  const roles = Array.isArray(input.roles) ? input.roles : [];
  const jobs = Array.isArray(input.jobs) ? input.jobs : [];
  if (roles.length < 1 || roles.length > 50) bad('roles_count', 'roles');
  if (jobs.length < 1 || jobs.length > 500) bad('jobs_count', 'jobs');
  const outRoles = [];
  const roleIds = new Set();
  roles.forEach((r, i) => {
    const p = `roles[${i}]`;
    if (!r || typeof r !== 'object') return bad('not_an_object', p);
    for (const k of Object.keys(r)) if (!['id', 'who', ...ROLE_LOCAL].includes(k)) bad('unknown_key', `${p}.${k}`);
    const id = str(r.id);
    const who = str(r.who);
    if (!id || !ROLE_ID.test(id)) bad('invalid_id', `${p}.id`);
    else if (roleIds.has(id)) bad('duplicate_id', `${p}.id`);
    else roleIds.add(id);
    if (!who || who.length > 200) bad('invalid_who', `${p}.who`);
    outRoles.push({ id, who });
  });
  const jobIds = new Set();
  jobs.forEach((j, i) => {
    const id = str(j?.id);
    if (id && JOB_ID.test(id)) {
      if (jobIds.has(id)) bad('duplicate_id', `jobs[${i}].id`);
      jobIds.add(id);
    }
  });
  const list = (v, p, max, each, min = 0) => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length < min || v.length > max) return bad('invalid_list', p), undefined;
    const o = v.map((x, n) => {
      const t = str(x);
      if (!t || t.length > each) bad('invalid_text', `${p}[${n}]`);
      return t;
    });
    return o;
  };
  const outJobs = jobs.map((j, i) => {
    const p = `jobs[${i}]`;
    if (!j || typeof j !== 'object') return bad('not_an_object', p), null;
    for (const k of Object.keys(j)) if (!JOB_KEYS.includes(k) && !JOB_LOCAL.includes(k)) bad('unknown_key', `${p}.${k}`);
    const o = {};
    o.id = str(j.id);
    if (!o.id || !JOB_ID.test(o.id)) bad('invalid_id', `${p}.id`);
    o.role = str(j.role);
    if (!o.role || !roleIds.has(o.role)) bad('unknown_role', `${p}.role`);
    o.goal = str(j.goal ?? j.job);
    if (!o.goal || o.goal.length > 400) bad('invalid_goal', `${p}.goal`);
    o.done_when = list(j.done_when, `${p}.done_when`, 5, 120, 1);
    if (o.done_when === undefined && j.done_when === undefined) bad('missing', `${p}.done_when`);
    const variants = list(j.variants, `${p}.variants`, 5, 120);
    if (variants) o.variants = variants;
    if (j.account_stage !== undefined) {
      if (!['signed_out','new','returning','at_limit','invited','shared','revoked'].includes(j.account_stage))
        bad('invalid_account_stage', `${p}.account_stage`);
      else o.account_stage = j.account_stage;
    }
    if (j.critical !== undefined) {
      if (typeof j.critical !== 'boolean') bad('invalid_boolean', `${p}.critical`);
      else o.critical = j.critical;
    }
    const ne = list(j.needs_existing, `${p}.needs_existing`, 10, 64);
    if (ne) o.needs_existing = ne;
    if (j.devices !== undefined) {
      if (!Array.isArray(j.devices) || j.devices.length < 1 || j.devices.length > 3 || new Set(j.devices).size !== j.devices.length || !j.devices.every((d) => DEVICES.includes(d))) bad('invalid_devices', `${p}.devices`);
      else o.devices = j.devices;
    }
    if (j.chain !== undefined) {
      const c = j.chain;
      if (!c || typeof c !== 'object' || Array.isArray(c)) bad('invalid_chain', `${p}.chain`);
      else {
        for (const k of Object.keys(c)) if (!['after', 'gives', 'what'].includes(k)) bad('unknown_key', `${p}.chain.${k}`);
        const after = str(c.after);
        if (!after || !jobIds.has(after) || after === o.id) bad('invalid_after', `${p}.chain.after`);
        if (!GIVES.includes(c.gives)) bad('invalid_gives', `${p}.chain.gives`);
        const what = str(c.what);
        if (!what || what.length > 120) bad('invalid_what', `${p}.chain.what`);
        o.chain = { after, gives: c.gives, what };
      }
    }
    if (j.collaborators !== undefined) {
      if (!Array.isArray(j.collaborators) || j.collaborators.length > 5 || new Set(j.collaborators).size !== j.collaborators.length) bad('invalid_collaborators', `${p}.collaborators`);
      else {
        j.collaborators.forEach((r, n) => roleIds.has(r) || bad('unknown_role', `${p}.collaborators[${n}]`));
        o.collaborators = j.collaborators;
      }
    }
    const cons = list(j.constraints, `${p}.constraints`, 10, 200);
    if (cons) o.constraints = cons;
    if (j.limits !== undefined) {
      if (!Array.isArray(j.limits) || j.limits.length > 5 || new Set(j.limits.map((l) => l?.rule)).size !== j.limits.length) bad('invalid_limits', `${p}.limits`);
      else
        o.limits = j.limits.map((l, n) => {
          if (!RULES.includes(l?.rule)) bad('invalid_rule', `${p}.limits[${n}].rule`);
          for (const k of Object.keys(l ?? {})) if (!['rule', 'until'].includes(k)) bad('unknown_key', `${p}.limits[${n}].${k}`);
          const until = l?.until === undefined ? undefined : str(l.until);
          if (l?.until !== undefined && (!until || until.length > 120)) bad('invalid_until', `${p}.limits[${n}].until`);
          return { rule: l?.rule, ...(until ? { until } : {}) };
        });
    }
    if (j.archived !== undefined) {
      const a = j.archived;
      if (!a || typeof a.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/.test(a.at) || !Number.isFinite(Date.parse(a.at)) ||
          typeof a.reason !== 'string' || !a.reason.trim() || a.reason.trim().length > 160 || Object.keys(a).some(k => !['at', 'reason'].includes(k)))
        bad('invalid_value', p + '.archived');
      else o.archived = { at: a.at, reason: a.reason.trim() };
    }
    o.source = j.source ?? 'drafted';
    if (!SOURCES.includes(o.source)) bad('invalid_source', `${p}.source`);
    if (j.evidence !== undefined) {
      if (!EVIDENCE.includes(j.evidence)) bad('invalid_evidence', `${p}.evidence`);
      else o.evidence = j.evidence;
    }
    return o;
  });
  // the chains have no cycles
  const after = new Map(outJobs.filter((j) => j?.chain?.after).map((j) => [j.id, j.chain.after]));
  for (const start of after.keys()) {
    const seen = new Set([start]);
    for (let at = after.get(start); at; at = after.get(at)) {
      if (seen.has(at)) {
        bad('chain_cycle', `jobs[${outJobs.findIndex((j) => j?.id === start)}].chain.after`);
        break;
      }
      seen.add(at);
    }
  }
  return problems.length ? { problems } : { list: { schema: LIST_SCHEMA, roles: outRoles, jobs: outJobs } };
}

// A missing upstream device is a planning gap. A prepared record may let the
// receiving role start, but cannot prove the skipped part of the journey.
export function chainRequirements(jobs) {
  const byId = new Map(jobs.map(j => [j.id,j]));
  return jobs.filter(j => j.chain && !j.archived).flatMap(job => {
    const links = [];
    const seen = new Set([job.id]);
    for (let cursor = job; cursor.chain;) {
      const parent = byId.get(cursor.chain.after);
      if (!parent || parent.archived || seen.has(parent.id)) throw Error('Invalid active chain');
      seen.add(parent.id);
      links.unshift({from:parent.id,to:cursor.id,gives:cursor.chain.gives,requires:cursor.chain.what});
      cursor = parent;
    }
    return (job.devices?.length ? job.devices : ['default']).map(device => {
      const missing = links.filter(({from}) => {
        const devices = byId.get(from).devices;
        return devices?.length && device !== 'default' && !devices.includes(device);
      }).map(({from}) => from);
      const path = [...links.map(l => l.from),job.id];
      const next = missing.length
        ? `Plan ${missing.join(', ')} on ${device}, or start with an isolated handoff and report only the remaining steps.`
        : `Verify the ${links[0].gives} from ${path[0]} before starting ${path[1]}. Keep one record across all steps.`;
      const deviceOptions = path.map(id => ({
        id, devices: byId.get(id).devices?.length ? byId.get(id).devices : [device],
      }));
      const checkpoints = links.map(({from,to,requires}) => ({
        id: to, from, to, fromRole: byId.get(from).role, toRole: byId.get(to).role,
        expected: requires, outcome: byId.get(to).done_when ?? [],
        // Repeated fields are compared across both sides of each transfer.
        carry: ['record'], channel: 'screen',
      }));
      return {job:job.id,device,path,links,missing,next,deviceOptions,checkpoints};
    });
  });
}

/** Each job's limits from its own words (the five rules, before any walk), and the one table the skill shows. */
export async function planList(list, accounts = null) {
  process.env.JC_START = process.env.JC_START || 'http://127.0.0.1:9/';
  process.env.JC_OUT = process.env.JC_OUT || path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', 'jobs-plan');
  const { limitsOfWords } = await import('./driver.mjs');
  const hidden = new Set(list.jobs.filter(j => j.archived).map(j => j.id));
  let previous = -1;
  while (previous !== hidden.size) {
    previous = hidden.size;
    for (const j of list.jobs) if (j.chain && hidden.has(j.chain.after)) hidden.add(j.id);
  }
  const jobs = list.jobs.filter(j => !hidden.has(j.id)).map((j) => {
    const words = [j.goal, ...(j.done_when ?? []), ...(j.variants ?? []), ...(j.constraints ?? [])].join(' . ');
    const found = limitsOfWords(words);
    if (j.needs_existing?.length) found.push({ rule: 'not_own', until: j.needs_existing.join(', ').slice(0, 120) });
    const limits = [...new Map([...(j.limits ?? []), ...found].map((l) => [l.rule, l])).values()].slice(0, 5);
    return { ...j, ...(limits.length ? { limits } : {}) };
  });
  const SAY = { pay: 'look only up to the payment step', send: 'sends only to test addresses', sales: 'a plan or sales request: never sent', credential: 'a password, key or outside sign-in: never', not_own: 'edits records that were already there: goes and is logged; deleting them is refused' };
  const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ');
  // a role with no test account (no account_file in jobs.yaml) can't be walked signed in: said in its own row (G21)
  const used = new Set(jobs.flatMap(j => [j.role, ...(j.collaborators ?? [])]));
  const needsAccount = accounts ? list.roles.map((r) => r.id).filter((id) => used.has(id) && !accounts.has(id)) : [];
  const roleCell = (r) => (needsAccount.includes(r) ? `${r} (needs a test account for ${r})` : r);
  const rows = jobs.map((j) => `| ${cell(j.id)} | ${cell(roleCell(j.role))} | ${cell(j.goal)} | ${cell((j.done_when ?? []).join('; '))} | ${cell((j.devices ?? ['default']).join(', '))} | ${cell(j.chain ? `after ${j.chain.after}: ${j.chain.gives} (${j.chain.what})${j.chain.gives === 'invite' ? '; could not tell until the run has its own inbox' : ''}` : '')} | ${cell((j.limits ?? []).map((l) => `${SAY[l.rule]}${l.until ? ` ("${l.until}")` : ''}`).join('; ') || 'none')} |`);
  const table = ['| Job | Role | Goal | Success words | Devices | Hands over | What our rules allow |', '|---|---|---|---|---|---|---|', ...rows].join('\n');
  const chains = chainRequirements(jobs);
  return { list: { ...list, jobs }, table, needsAccount, chains };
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
  let input = null;
  try {
    input = JSON.parse(fs.readFileSync(path.resolve(one('--jobs') ?? ''), 'utf8'));
  } catch {
    out({ ok: false, error: 'no jobs: --jobs <jobs.json> (jobs.yaml as JSON)' }, 2);
  }
  const r = checkList(input);
  if (r.problems) out({ ok: false, problems: r.problems.slice(0, 50) }, 1);
  if (args[0] === 'check') out({ ok: true, list: r.list });
  if (args[0] === 'plan') {
    const p = await planList(r.list, new Set((input.roles ?? []).filter((x) => typeof x?.account_file === 'string' && x.account_file.trim()).map((x) => String(x.id).trim())));
    out({ ok: true, list: p.list, table: p.table, ...(p.chains.length ? {chains:p.chains} : {}), ...(p.needsAccount.length ? { needsAccount: p.needsAccount } : {}) });
  }
  out({ ok: false, error: 'usage: jobs.mjs check|plan --jobs <jobs.json>' }, 2);
}
