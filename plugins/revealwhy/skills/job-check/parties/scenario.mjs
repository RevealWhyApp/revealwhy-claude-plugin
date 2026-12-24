#!/usr/bin/env node
/**
 * job-check's one preparation step for a scenario with several parties.
 *
 * The owner describes a scenario once ("an operator asks a hotel for details, the hotel passes one section to a
 * colleague, the operator reads the reply"). The assistant writes it down as scenario/1 (roles, legs, who hands what
 * to whom, and the conditions it should hold under). This step does the rest, with no question about anything the
 * scenario or the product file already says:
 *
 *   node scenario.mjs prepare --scenario <scenario.json> [--dir <product folder>] [--yes]
 *
 * It answers scenario-ready/1:
 *   - each role's test identity: a stored account when the product file names one that is there, otherwise an account
 *     this run signs up through the driver, `<role>-1-<run>@test.revealwhy.com`, which is also that role's run mailbox;
 *   - each condition as a variant with its own legs, handovers (what must survive, where it is received, by when,
 *     and the reference to carry) and one browser per role with every driver setting filled in;
 *   - `creates`: everything the run will make;
 *   - `question`: at most one, the owner's yes to act on the named address. `--yes` records that yes, makes the run
 *     folder and writes the plan;
 *   - `missing`: each entry is one missing thing and the one action that supplies it.
 *
 * The safety rules are the driver's and do not change here: it never pays, never sends outside test addresses, never
 * changes what the walk did not create and never shows an account. A leg whose words pay is planned look-only.
 *
 * scenario/1:
 *   { "schema": "scenario/1", "id": "onboarding", "name": "Hotel onboarding", "site": "https://staging.example.com",
 *     "sign_up": true,                              // optional: the site lets a newcomer sign up (else it is probed)
 *     "mailbox_page": "/inbox?to={address}",        // optional: a page that shows a test address's mail (the product's
 *                                                   // own practice inbox, or the staging mail catcher)
 *     "roles": [{ "id": "operator", "who": "Runs the marketplace", "signs_in": true }],
 *     "legs":  [{ "id": "HD1", "role": "operator", "goal": "…", "done_when": ["…"], "devices": ["computer"] },
 *               { "id": "HD2", "role": "hotel_contact", "goal": "…", "done_when": ["…"], "after": "HD1",
 *                 "receives": { "gives": "invite", "what": "the request", "by": "mailbox", "within_seconds": 300 } }],   // 300 s is the default by mail
 *     "variants": [{ "id": "direct", "say": "One contact answers everything", "without": ["HD3"],
 *                    "with": { "HD1": { "goal": "…" } } }] }
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileOf, problemsOf, readProduct, startOf } from '../product.mjs';

export const SCENARIO_SCHEMA = 'scenario/1';
export const READY_SCHEMA = 'scenario-ready/1';
export const MAIL_DOMAIN = 'test.revealwhy.com';

const ROLE_ID = /^[a-z0-9_-]{1,64}$/;
const LEG_ID = /^[A-Za-z0-9_-]{1,16}$/;
const VARIANT_ID = /^[a-z0-9_-]{1,32}$/;
const DEVICES = ['computer', 'phone', 'tablet'];
const GIVES = ['link', 'record', 'invite', 'text'];
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
// a verb that changes something on the site. A goal with none of them is looked at first, never blocked.
const WRITES = /\b(add|ask|claim|connect|import|save|edit|create|fill|update|delete|remove|submit|publish|accept|complete|share|activate|register|sign up|switch|change|withdraw|revoke|reply|answer|upload|enable|send|invite|pass|delegate|assign|book|request)\b/i;
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The address the driver gives a sign-up: `<role>-<n>-<run>@test.revealwhy.com` (driver.mjs, doSignup). */
export const roleSlug = (r) => String(r ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'user';
export const addressOf = (role, n, run) => `${roleSlug(role)}-${n}-${run}@${MAIL_DOMAIN}`;
export const newRunCode = () => Array.from(randomBytes(12), (b) => BASE32[b & 31]).join('');
const originOf = (s) => new URL(String(s)).origin;
const isLocal = (site) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(site).hostname);

/** The scenario as written, or its problems as {code, path}. */
export function checkScenario(input) {
  const problems = [];
  const bad = (code, p) => problems.push({ code, path: p });
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { problems: [{ code: 'not_an_object', path: '' }] };
  if (input.schema !== undefined && input.schema !== SCENARIO_SCHEMA) bad('unknown_schema', 'schema');
  if (!str(input.id) || !VARIANT_ID.test(input.id)) bad('invalid_id', 'id');
  if (!str(input.name) || input.name.length > 120) bad('invalid_name', 'name');
  try {
    const u = new URL(String(input.site));
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) bad('invalid_site', 'site');
  } catch {
    bad('invalid_site', 'site');
  }
  if (input.sign_up !== undefined && typeof input.sign_up !== 'boolean') bad('invalid_boolean', 'sign_up');
  if (input.mailbox_page !== undefined && !(str(input.mailbox_page) && input.mailbox_page.includes('{address}') && input.mailbox_page.length <= 300)) bad('invalid_mailbox_page', 'mailbox_page');
  const roles = Array.isArray(input.roles) ? input.roles : [];
  const legs = Array.isArray(input.legs) ? input.legs : [];
  if (roles.length < 1 || roles.length > 20) bad('roles_count', 'roles');
  if (legs.length < 1 || legs.length > 20) bad('legs_count', 'legs');
  const roleIds = new Set();
  roles.forEach((r, i) => {
    if (!str(r?.id) || !ROLE_ID.test(r.id) || roleIds.has(r.id)) bad('invalid_id', `roles[${i}].id`);
    else roleIds.add(r.id);
    if (!str(r?.who) || r.who.length > 200) bad('invalid_who', `roles[${i}].who`);
    if (r?.signs_in !== undefined && typeof r.signs_in !== 'boolean') bad('invalid_boolean', `roles[${i}].signs_in`);
  });
  const legIds = new Set(legs.map((l) => l?.id).filter((id) => str(id) && LEG_ID.test(id)));
  const seen = new Set();
  legs.forEach((l, i) => {
    const p = `legs[${i}]`;
    if (!l || typeof l !== 'object') return bad('not_an_object', p);
    if (!str(l.id) || !LEG_ID.test(l.id) || seen.has(l.id)) bad('invalid_id', `${p}.id`);
    seen.add(l.id);
    if (!roleIds.has(l.role)) bad('unknown_role', `${p}.role`);
    if (!str(l.goal) || l.goal.length > 400) bad('invalid_goal', `${p}.goal`);
    if (!Array.isArray(l.done_when) || l.done_when.length < 1 || l.done_when.length > 5 || !l.done_when.every((w) => str(w) && w.length <= 120)) bad('invalid_done_when', `${p}.done_when`);
    if (l.devices !== undefined && !(Array.isArray(l.devices) && l.devices.length && l.devices.every((d) => DEVICES.includes(d)))) bad('invalid_devices', `${p}.devices`);
    if (l.mode !== undefined && !['look', 'act'].includes(l.mode)) bad('invalid_mode', `${p}.mode`);
    if (l.after !== undefined && (!legIds.has(l.after) || l.after === l.id)) bad('invalid_after', `${p}.after`);
    if (l.receives !== undefined) {
      const r = l.receives;
      if (l.after === undefined) bad('receives_without_after', `${p}.receives`);
      else if (!r || !GIVES.includes(r.gives) || !str(r.what) || r.what.length > 120 || (r.by !== undefined && !['mailbox', 'screen'].includes(r.by)) ||
        (r.within_seconds !== undefined && !(Number.isInteger(r.within_seconds) && r.within_seconds >= 1 && r.within_seconds <= 3600))) bad('invalid_receives', `${p}.receives`);
    }
  });
  // no cycles
  const after = new Map(legs.filter((l) => l?.after).map((l) => [l.id, l.after]));
  for (const start of after.keys()) {
    const walk = new Set([start]);
    for (let at = after.get(start); at; at = after.get(at)) {
      if (walk.has(at)) {
        bad('chain_cycle', `legs[${legs.findIndex((l) => l?.id === start)}].after`);
        break;
      }
      walk.add(at);
    }
  }
  if (input.variants !== undefined) {
    if (!Array.isArray(input.variants) || input.variants.length < 1 || input.variants.length > 12) bad('invalid_variants', 'variants');
    else {
      const ids = new Set();
      input.variants.forEach((v, i) => {
        const p = `variants[${i}]`;
        if (!str(v?.id) || !VARIANT_ID.test(v.id) || ids.has(v.id)) bad('invalid_id', `${p}.id`);
        ids.add(v?.id);
        if (!str(v?.say) || v.say.length > 200) bad('invalid_say', `${p}.say`);
        if (v?.without !== undefined && !(Array.isArray(v.without) && v.without.every((id) => legIds.has(id)))) bad('unknown_leg', `${p}.without`);
        if (v?.with !== undefined && !(v.with && typeof v.with === 'object' && Object.keys(v.with).every((id) => legIds.has(id)))) bad('unknown_leg', `${p}.with`);
      });
    }
  }
  return problems.length ? { problems } : { scenario: input };
}

/** Each condition as its own chain. A leg that is left out is joined around: what followed it follows its sender. */
export function variantsOf(scenario) {
  const all = scenario.variants?.length ? scenario.variants : [{ id: 'default', say: 'As described' }];
  const byId = new Map(scenario.legs.map((l) => [l.id, l]));
  return all.map((v) => {
    const out = new Set(v.without ?? []);
    const legs = scenario.legs.filter((l) => !out.has(l.id)).map((l) => {
      let after = l.after;
      while (after && out.has(after)) after = byId.get(after)?.after;
      const { after: _a, ...rest } = { ...l, ...(v.with?.[l.id] ?? {}) };
      // a leg whose sender is gone starts on its own, and receives nothing
      return after ? { ...rest, after } : (({ receives: _r, ...solo }) => solo)(rest);
    });
    return { id: v.id, say: v.say, legs };
  });
}

/** The job list (job-list/1) of the scenario: its legs as jobs with their chains, ready for jobs.mjs and the server. */
export function listOf(scenario) {
  const says = (scenario.variants ?? []).map((v) => v.say).slice(0, 5);
  return {
    roles: scenario.roles.map((r) => ({ id: r.id, who: r.who })),
    jobs: scenario.legs.map((l) => ({
      id: l.id, role: l.role, goal: l.goal, done_when: l.done_when,
      ...(l.devices ? { devices: l.devices } : {}),
      ...(l.after ? { chain: { after: l.after, gives: l.receives?.gives ?? 'record', what: l.receives?.what ?? 'the same item' } } : {}),
      ...(says.length ? { variants: says } : {}),
      source: 'drafted', evidence: 'owner',
    })),
  };
}

/** Each variant signs up its own people: its code (and so its addresses) comes from the run's code and its id. */
export const variantCode = (run, variant) => Array.from(createHash('sha256').update(`${run}|${variant}`).digest().subarray(0, 12), (b) => BASE32[b & 31]).join('');
const reference = (run, scenario, variant, handover) => {
  const h = createHash('sha256').update([run, scenario, variant, handover].join('|')).digest();
  return 'RW-' + Array.from(h.subarray(0, 6), (b) => BASE32[b & 31]).join('');
};

/**
 * From the scenario and what is true on this machine to the readiness answer. Pure.
 * facts: { product, stored: Set<label>, envSet: Set<name>, signUp?: boolean|null, approved?: boolean, limits?: {leg: [{rule}]},
 *          run: { dir, code }, here, environ?, proxy?: boolean, browser?: { dir, chromium } }
 */
export function prepareScenario(scenario, facts) {
  const product = facts.product ?? null;
  const origin = originOf(scenario.site);
  const run = facts.run;
  const here = facts.here ?? path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const signUp = scenario.sign_up ?? facts.signUp ?? null;
  const allowed = facts.approved === true || (product?.mode === 'act' && (product.act_origins ?? []).some((o) => originOf(o) === origin));
  const missing = [];
  const miss = (kind, what, action, affects = []) => {
    const m = missing.find((x) => x.what === what);
    if (m) m.affects = scenario.legs.map((l) => l.id).filter((id) => m.affects.includes(id) || affects.includes(id));
    else missing.push({ kind, what, action, affects: [...affects] });
  };

  // ── roles: an identity and a mailbox each ──
  const slugs = new Set();
  const roles = scenario.roles.map((r) => {
    const named = product?.roles?.[r.id];
    let identity;
    if (r.signs_in === false) identity = { kind: 'guest' };
    else if (named?.account && facts.stored?.has(named.account)) identity = { kind: 'stored', label: named.account };
    else if (named?.account_env && named.account_env.every((v) => facts.envSet?.has(v))) identity = { kind: 'env', names: [...named.account_env] };
    else if (signUp === true) identity = { kind: 'run' };
    else identity = { kind: 'missing' };
    if (identity.kind === 'run' || identity.kind === 'guest') {
      let slug = roleSlug(r.id);
      for (let i = 2; slugs.has(slug); i++) slug = roleSlug(r.id).slice(0, 12 - String(i).length) + i;
      slugs.add(slug);
      identity = { ...identity, slug };
    }
    return { id: r.id, who: r.who, identity };
  });
  const missingAccount = (r) => {
    const named = product?.roles?.[r.id];
    return named?.account_env
      ? { what: `a test account for ${r.id}`, action: `Set ${named.account_env.join(' and ')} in the shell that starts Claude Code (never in chat), then prepare again.` }
      : { what: `a test account for ${r.id}`, action: `Store it once in your own terminal (never in chat): node ${path.join(here, 'driver.mjs')} --store-account ${named?.account ?? r.id}${signUp === null ? ' . If the site lets a newcomer sign up, say "sign_up": true in the scenario instead.' : ''}` };
  };

  // ── variants: legs, handovers, one browser per role ──
  let port = 7391;
  const variants = variantsOf(scenario).map((v) => {
    // this variant's own people: a run mailbox for every role the run signs up or that has no account at all
    const code = variantCode(run.code, v.id), runDir = path.join(run.dir, v.id);
    const roleOf = new Map(roles.map((r) => [r.id, { ...r, mailbox: r.identity.slug ? addressOf(r.identity.slug, 1, code) : null }]));
    const refused = new Map(); // leg → the missing things
    const legs = v.legs.map((l) => {
      const role = roleOf.get(l.role);
      const sends = v.legs.some((x) => x.after === l.id);
      const pays = (facts.limits?.[l.id] ?? []).some((x) => x.rule === 'pay' || x.rule === 'credential');
      const mode = pays ? 'look' : l.mode ?? (sends || l.after || WRITES.test(l.goal) ? 'act' : 'look');
      // what this leg lacks: what the legs before it lack, then its own role's account
      const lacks = [...(l.after ? refused.get(l.after) ?? [] : []), ...(role.identity.kind === 'missing' ? [missingAccount(role).what] : [])];
      if (lacks.length) refused.set(l.id, [...new Set(lacks)]);
      return { id: l.id, role: l.role, device: l.devices?.[0] ?? 'computer', ...(l.after ? { after: l.after } : {}), mode,
        ...(pays ? { limit: 'never pays or gives a credential: it looks up to that step, and the step is the answer' } : {}),
        why: l.mode ? 'as the scenario says' : pays ? 'our rules' : mode === 'act' ? (sends || l.after ? 'it is part of a handover' : 'the goal names a change') : 'the goal names no change: it is looked at first',
        state: refused.has(l.id) ? 'refused' : l.after ? 'after' : 'ready', ...(refused.has(l.id) ? { missing: refused.get(l.id)[0] } : {}),
        done_when: [...l.done_when], goal: l.goal };
    });
    for (const [leg, lacks] of refused) for (const what of lacks) {
      const role = roles.find((r) => r.identity.kind === 'missing' && missingAccount(r).what === what);
      miss('refused', what, missingAccount(role).action, [leg]);
    }
    const legOf = new Map(legs.map((l) => [l.id, l]));
    const handovers = v.legs.filter((l) => l.after).map((l) => {
      const from = legOf.get(l.after), to = legOf.get(l.id);
      const gives = l.receives?.gives ?? 'record';
      const by = l.receives?.by ?? (gives === 'invite' ? 'mailbox' : 'screen');
      const receiver = roleOf.get(to.role);
      const h = { id: l.id, from: from.id, to: to.id, fromRole: from.role, toRole: to.role, gives, what: l.receives?.what ?? 'the same item', carry: ['reference'],
        channel: by === 'screen' ? 'screen' : scenario.mailbox_page ? 'mailbox_page' : 'mailbox',
        // the owner's decision of 22 December: a handover by mail may take up to 5 minutes before it counts as late
        withinSeconds: l.receives?.within_seconds ?? (by === 'screen' ? 30 : 300),
        reference: reference(code, scenario.id, v.id, l.id), planned: 'provable' };
      if (from.state === 'refused' || to.state === 'refused') h.planned = 'refused';
      else if (from.mode === 'look') Object.assign(h, { planned: 'could_not_tell', reason: `${from.id} only looks, so nothing leaves it` });
      else if (by === 'mailbox' && !receiver.mailbox) {
        Object.assign(h, { planned: 'could_not_tell', reason: `the mailbox of ${to.role}'s own test account is not ours to read` });
        miss('unproven', `a way to see what reaches ${to.role}`, `If the product shows it to the signed-in ${to.role}, say "by": "screen" on ${l.id}. Otherwise let the run sign ${to.role} up, so it has a run mailbox.`, [l.id]);
      } else if (h.channel === 'mailbox') {
        Object.assign(h, { planned: 'could_not_tell', reason: 'no reader for run mailboxes on this machine' });
        miss('unproven', 'a reader for the run mailboxes', 'Say "mailbox_page" in the scenario: the page of the product or of its staging mail catcher that shows a test address\'s mail, with {address} where the address goes.', [l.id]);
      }
      return h;
    });
    // one browser per role for the whole variant: an account the run signed up lives only in its driver's memory
    const drivers = {};
    for (const l of legs) {
      if (l.state === 'refused' || drivers[l.role]) continue;
      const role = roleOf.get(l.role);
      const mine = legs.filter((x) => x.role === l.role && x.state !== 'refused');
      const act = mine.some((x) => x.mode === 'act');
      const out = path.join(runDir, l.role);
      const origins = [...new Set([origin, ...(product?.act_origins ?? []).map(originOf)])];
      const mailOrigin = scenario.mailbox_page && /^https?:/.test(scenario.mailbox_page) ? originOf(scenario.mailbox_page) : null;
      const env = {
        JC_START: scenario.site, JC_MODE: act ? 'act' : 'look',
        ...(act ? { JC_ACT_ORIGINS: origins.join(',') } : {}),
        ...(product?.signin_origins?.length ? { JC_SIGNIN_ORIGINS: product.signin_origins.map(originOf).join(',') } : {}),
        ...(mailOrigin && mailOrigin !== origin ? { JC_ORIGINS: mailOrigin } : {}),
        ...(product?.act_create?.length && act ? { JC_ACT_CREATE: product.act_create.join(',') } : {}),
        ...(product?.test_addresses?.length ? { JC_TEST_ADDRESSES: product.test_addresses.join(',') } : {}),
        ...(role.identity.kind === 'run' && act ? { JC_SIGNUP: '1' } : {}),
        ...(role.identity.kind === 'stored' ? { JC_ACCOUNT: role.identity.label } : {}),
        ...(role.identity.kind === 'env' ? { JC_ACCOUNT_ENV: role.identity.names.join(':') } : {}),
        ...(facts.proxy && !isLocal(scenario.site) ? { JC_USE_ENV_PROXY: '1' } : {}),
        ...(l.device !== 'computer' ? { JC_DEVICE: l.device } : {}),
        ...(facts.browser?.chromium ? { JC_CHROMIUM: facts.browser.chromium } : {}),
        JC_ROUTE: 'menus', JC_MAX_STEPS: String(40 * mine.length), JC_PORT: String(port++), JC_OUT: out, JC_RUN_DIR: runDir,
      };
      const accounts = Object.fromEntries((role.identity.names ?? []).map((n) => [n, 'set']));
      // the driver starts from the folder where its browser resolves (the doctor finds it)
      drivers[l.role] = { role: l.role, device: l.device, legs: mine.map((x) => x.id), env, accountVars: Object.keys(accounts), ...(facts.browser?.dir ? { cwd: facts.browser.dir } : {}),
        start: `${facts.browser?.dir ? `cd '${facts.browser.dir}' && ` : ''}${startOf({ env, accounts }, facts.environ ?? {})} node '${path.join(here, 'driver.mjs')}'` };
    }
    // what each fresh visitor is told: the role, the goal, what it received and where to send. Never the done-when words.
    for (const l of legs) {
      const role = roleOf.get(l.role);
      const first = legs.find((x) => x.role === l.role && x.state !== 'refused') === l;
      const inbound = handovers.find((h) => h.to === l.id), outbound = handovers.filter((h) => h.from === l.id);
      l.brief = {
        role: role.who, goal: l.goal,
        start: !first ? 'You are already signed in from before.' : role.identity.kind === 'run' ? `Open the sign-up page and send {"action":"signup","role":"${role.identity.slug}"}.` : role.identity.kind === 'guest' ? 'You have no account.' : 'If the product asks you to sign in, send {"action":"signin"}.',
        ...(inbound ? { received: `You were sent ${inbound.what}.${role.mailbox ? ` Your address is ${role.mailbox}.` : ''}` } : {}),
        ...(outbound.length ? { send: outbound.map((h) => `${roleOf.get(h.toRole).mailbox ? `Send ${h.what} to ${roleOf.get(h.toRole).mailbox}.` : `Send ${h.what} to the ${h.toRole} test user as the product lists them; type no address you were not given.`} Put ${h.reference} in its name, subject or note.`).join(' ') } : {}),
      };
    }
    const used = new Set(legs.map((l) => l.role));
    return { id: v.id, say: v.say, run: code, runDir, roles: [...roleOf.values()].filter((r) => used.has(r.id)).map((r) => ({ id: r.id, mailbox: r.mailbox })), legs, handovers, drivers };
  });

  // ── what the run will make, and the one question ──
  const creates = [
    // each variant has its own people, so a condition never meets what another one left behind
    ...variants.flatMap((v) => v.roles.filter((r) => roles.find((x) => x.id === r.id).identity.kind === 'run' && v.drivers[r.id]).map((r) => ({ kind: 'account', variant: v.id, role: r.id, what: `a test account for ${r.id} on ${origin} (${v.id}), signed up by the run as ${r.mailbox}, which is also its run mailbox` }))),
    ...variants.flatMap((v) => v.roles.filter((r) => r.mailbox && roles.find((x) => x.id === r.id).identity.kind === 'guest').map((r) => ({ kind: 'mailbox', variant: v.id, role: r.id, what: `a run mailbox for ${r.id} (${v.id}): ${r.mailbox}` }))),
    { kind: 'records', what: `on ${origin}: what these accounts create while doing the legs, and nothing else is changed` },
    { kind: 'folder', what: `the run folder ${run.dir} (screens and logs, on this machine)` },
    ...(product ? [] : [{ kind: 'file', what: 'the product file .job-check/product.json (settings and the names of account variables, never a value)' }]),
  ];
  const runnable = variants.some((v) => v.legs.some((l) => l.state !== 'refused'));
  const acts = variants.some((v) => v.legs.some((l) => l.state !== 'refused' && l.mode === 'act'));
  const question = runnable && acts && !allowed
    ? { id: 'act', ask: `May the test visitors act on ${origin} as the accounts listed under "creates"? They never pay, send only to @${MAIL_DOMAIN} addresses, and change nothing they did not create.`, yes: 'prepare again with --yes' }
    : null;
  const refusals = missing.filter((m) => m.kind === 'refused');
  const state = !runnable ? 'refused' : question ? 'needs_answer' : 'ready';
  const say = state === 'refused' ? `Missing: ${refusals[0].what}. ${refusals[0].action}`
    : state === 'needs_answer' ? question.ask
    : `Ready: ${variants.length} variant${variants.length === 1 ? '' : 's'}, ${roles.length} role${roles.length === 1 ? '' : 's'}${refusals.length ? `; ${refusals.length} thing${refusals.length === 1 ? '' : 's'} missing for some legs` : ''}.`;
  return {
    schema: READY_SCHEMA, state, say, question, missing,
    scenario: { id: scenario.id, name: scenario.name }, site: scenario.site, run: run.code, runDir: run.dir,
    ...(scenario.mailbox_page ? { mailboxPage: scenario.mailbox_page } : {}),
    roles, creates, variants, list: listOf(scenario),
    counts: { questions: question ? 1 : 0, manual: refusals.length },
  };
}

/** The plan of one variant in the shape handoff.mjs's storyOf takes. */
export function planOf(ready, variantId) {
  const v = ready.variants.find((x) => x.id === variantId);
  if (!v) throw Error(`no variant "${variantId}"`);
  return {
    scenario: ready.scenario, variant: { id: v.id, say: v.say }, site: ready.site, run: v.run,
    roles: ready.roles.map((r) => ({ id: r.id, who: r.who, identity: r.identity.kind })),
    legs: v.legs.map((l) => ({ id: l.id, role: l.role, device: l.device, ...(l.after ? { after: l.after } : {}) })),
    handovers: v.handovers,
  };
}

// ───────────────────────────── what is true on this machine ─────────────────────────────

/** Does the start page offer a sign-up? One plain GET of the address the owner named; nothing is sent. */
export async function probeSite(site, fetcher = fetch) {
  try {
    const r = await fetcher(site, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
    const html = (await r.text()).slice(0, 400000);
    const links = [...html.matchAll(/<(a|button)\b([^>]*)>([\s\S]{0,200}?)<\/\1>/gi)];
    const signUp = links.some(([, , attrs, text]) => /href\s*=\s*["'][^"']*(sign-?up|register|join)\b/i.test(attrs) || /^\s*(sign ?up|create (an? |your )?(free )?account|register|join( now| free)?|get started( free)?|start free)\s*$/i.test(text.replace(/<[^>]+>/g, ' ')));
    return { up: true, signUp: signUp ? true : null };
  } catch {
    return { up: false, signUp: null };
  }
}

export async function gatherFacts(scenario, { dir, yes = false, environ = process.env, home = environ.HOME || os.homedir(), runRoot } = {}) {
  const p = readProduct(dir);
  const product = p.missing || p.problems?.length ? null : p.product;
  const accountDir = environ.JC_ACCOUNT_DIR ?? path.join(home, '.job-check');
  const stored = new Set(Object.values(product?.roles ?? {}).map((a) => a.account).filter((l) => l && fs.existsSync(path.join(accountDir, `${l}.account`))));
  const envSet = new Set(Object.values(product?.roles ?? {}).flatMap((a) => a.account_env ?? []).filter((v) => environ[v]));
  const probe = scenario.sign_up === undefined || !isLocal(scenario.site) ? await probeSite(scenario.site) : { up: null, signUp: null };
  let limits = {};
  try {
    const { planList, checkList } = await import('../jobs.mjs');
    const c = checkList(listOf(scenario));
    if (c.list) limits = Object.fromEntries((await planList(c.list)).list.jobs.filter((j) => j.limits?.length).map((j) => [j.id, j.limits]));
  } catch {
    limits = {};
  }
  const proxyUrl = environ.HTTPS_PROXY || environ.https_proxy || '';
  let proxy = false;
  try {
    const u = new URL(proxyUrl);
    proxy = !u.username && !u.password;
  } catch {
    proxy = false;
  }
  const { findBrowser, browserCandidates } = await import('./doctor.mjs');
  const found = findBrowser({ candidates: browserCandidates({ environ, home }), environ });
  const browser = found && found.missing === undefined ? { dir: found.dir, chromium: found.chromium } : null;
  const date = new Date().toISOString().slice(0, 10);
  const id = `${new Date().toISOString().slice(11, 19).replace(/:/g, '')}-${randomBytes(3).toString('hex')}`;
  const root = runRoot ?? path.join(path.resolve(dir ?? process.cwd()), '.job-check', 'runs', date);
  return { product, productProblems: p.problems ?? [], stored, envSet, signUp: probe.signUp, siteUp: probe.up, approved: yes, limits, proxy, environ, browser,
    run: { dir: path.join(root, `run-${id}`), code: newRunCode() }, here: path.dirname(path.dirname(fileURLToPath(import.meta.url))) };
}

/** After the owner's yes: the run folder with its code (the file the driver's sign-up reads), the product file, the plan. */
export function writeRun(scenario, ready, { dir } = {}) {
  fs.mkdirSync(ready.runDir, { recursive: true });
  for (const v of ready.variants) {
    fs.mkdirSync(v.runDir, { recursive: true });
    // the file the driver's sign-up reads its code from: the addresses are known before any walk
    fs.writeFileSync(path.join(v.runDir, 'run-accounts.json'), JSON.stringify({ run: v.run, count: 0 }), { mode: 0o600, flag: 'wx' });
    fs.writeFileSync(path.join(v.runDir, '.job-check-run'), '');
  }
  fs.writeFileSync(path.join(ready.runDir, 'scenario.json'), JSON.stringify(scenario, null, 1));
  fs.writeFileSync(path.join(ready.runDir, 'scenario-ready.json'), JSON.stringify(ready, null, 1), { mode: 0o600 });
  // the yes is kept in the product file, so the next run of this product asks nothing
  if (ready.variants.some((v) => v.legs.some((l) => l.mode === 'act' && l.state !== 'refused'))) {
    const f = fileOf(dir);
    const origin = originOf(scenario.site);
    const old = readProduct(dir);
    const base = old.missing || old.problems?.length ? { version: 1, site: scenario.site, roles: {} } : old.product;
    const next = { ...base, mode: 'act', act_origins: [...new Set([...(base.act_origins ?? []), origin])] };
    if (!problemsOf(next).length) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(next, null, 2) + '\n');
    }
  }
  return path.join(ready.runDir, 'scenario-ready.json');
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
  if (args[0] !== 'prepare') out({ ok: false, error: 'usage: scenario.mjs prepare --scenario <scenario.json> [--dir <product folder>] [--yes]' }, 2);
  let input = null;
  try {
    input = JSON.parse(fs.readFileSync(path.resolve(one('--scenario') ?? ''), 'utf8'));
  } catch {
    out({ ok: false, error: 'no scenario: --scenario <scenario.json>' }, 2);
  }
  const c = checkScenario(input);
  if (c.problems) out({ ok: false, problems: c.problems }, 1);
  const yes = args.includes('--yes');
  const facts = await gatherFacts(c.scenario, { dir: one('--dir'), yes, runRoot: one('--runs') });
  if (facts.siteUp === false) out({ ok: false, state: 'refused', say: `Missing: an answer from ${c.scenario.site}. Start the site or correct its address, then prepare again.` }, 1);
  const ready = prepareScenario(c.scenario, facts);
  // before the yes nothing is made, and the addresses are not final: they are shown without the run's code
  if (ready.state !== 'ready') {
    const mask = (s) => String(s).replace(/-1-[a-z2-7]{12}@/g, '-1-…@');
    out({ ok: false, state: ready.state, say: mask(ready.say), question: ready.question, missing: ready.missing, creates: ready.creates.map((x) => ({ ...x, what: mask(x.what) })),
      variants: ready.variants.map((v) => ({ id: v.id, say: v.say, legs: v.legs.map((l) => ({ id: l.id, role: l.role, mode: l.mode, state: l.state, ...(l.missing ? { missing: l.missing } : {}) })), handovers: v.handovers.map((h) => ({ id: h.id, from: h.fromRole, to: h.toRole, channel: h.channel, planned: h.planned, ...(h.reason ? { reason: h.reason } : {}) })) })), counts: ready.counts }, 1);
  }
  const file = writeRun(c.scenario, ready, { dir: one('--dir') });
  out({ ok: true, state: ready.state, say: ready.say, plan: file, missing: ready.missing, creates: ready.creates, variants: ready.variants, counts: ready.counts });
}
