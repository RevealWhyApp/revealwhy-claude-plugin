#!/usr/bin/env node
/**
 * job-check browser driver: one Chromium page, driven over HTTP on 127.0.0.1, with a screenshot after every action.
 * It enforces the safety rules of SKILL.md (next to this file) in code, so a helper's mistake or a page's trick cannot break them:
 *   - LOOK (the default, and every origin not named for acting): no write leaves the browser, except the driver's own
 *     sign-in; no socket message is sent; no address that signs out, deletes, accepts, sends or publishes is opened;
 *   - ACT (only on JC_ACT_ORIGINS, the origins the owner named for acting: a test copy or a live site): never a payment, a plan change, a delete or an account change;
 *     a send only to the test addresses; every write is logged for the "left on the product" list;
 *   - always: pages stay on the product; every redirect hop is checked; the test account's values are read from a file
 *     (never the environment), typed only by the driver's own sign-in, blurred in screenshots and never returned.
 *
 * Start from a folder where `require('playwright')` works:
 *   JC_START=https://staging.example.com JC_MODE=look|act JC_OUT=/abs/dir [JC_PORT=7391] [JC_ACT_ORIGINS=<the origins named for acting>]
 *   [JC_ORIGINS=<other product origins, look only unless also in JC_ACT_ORIGINS>] [JC_SIGNIN_ORIGINS=https://x.auth0.com]
 *   [JC_SECRET_FILE=~/.job-check/<role>.account (USERNAME=… and PASSWORD=… lines)] [JC_TEST_ADDRESSES=a@x.test,+15550100]
 *   [JC_NO_SEND=1] [JC_MAX_STEPS=40] [JC_DEVICE=desktop|phone|tablet] [JC_CHROMIUM=/path/to/chrome]
 *   [JC_DONE_WHEN='["Task saved"]' (the journey's done-when words: the driver records when each is on the screen;
 *    they are never passed to the visitor and never returned in an answer)] node driver.mjs
 * It prints one line {"ready":true,"token":…}. Then:  curl -s -H 'x-jc: <token>' 127.0.0.1:<port>/do -d '<json>'
 * Actions: open {url} · click {name, near?, index?} · hover {name} · type {label, text} · select {label, option} · key {key}
 *          scroll {direction, in?} · swipe {direction the finger moves} · back · wait {seconds, until?} · signin · look · stop
 * Measuring: on by default (JC_MEASURE=off to turn it off; JC_MEASURE_ROUTES=1 also follows same-site links)
 * The walk's record: walk.json in JC_OUT (witness.mjs): the plugin, the measured viewport, the build mark at the start
 *   and the end, the done-when words seen, and one interruption code when neither the product nor the visitor ended the walk.
 * Opt-ins: JC_EDIT_EXISTING=<record types> (act mode) · JC_PARENT_TYPES=<parent types> (act mode) · JC_LOOK_ASSISTANT=1 (look and act mode) · store an account encrypted:
 *   node driver.mjs --store-account ~/.job-check/<role>.account   (typed by the person, in their own terminal)
 */
import { identityReturn } from './identity-return.mjs';
import { labelIncompleteFrame } from './read-only-frame.mjs';
import { teamWorkspace, teamRequest, permitsApiRead, ownerSetupRequest, ownedDemo, firstJourneyRequest, accessApprovalRequest, accessLinkNavigation, ACCESS_CODE } from './read-api.mjs';
import { meaningMonitor } from './meaning.mjs';
import { harmOf } from './gates/harm.mjs'; // lane 9: every stop of ours names the harm it prevented
import { personOf } from './visitor/people.mjs';
import { realism } from './visitor/realism.mjs';
import { buildMarkOf, classifyInterruption, deviceOfViewport, doneWhenWitness, frameCheck, parseDoneWhen, pluginInfo, WALK_SCHEMA } from './witness.mjs';
const reviewMeaning = meaningMonitor();
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const env = process.env;
// SIGUSR1 asks the run to stop (no further writes). Installed first, so an early signal never opens Node's inspector while
// the test account is in memory.
const STOP_SIGNAL = { on: false };
process.on('SIGUSR1', () => (STOP_SIGNAL.on = true));
/**
 * `node driver.mjs --store-account <file>`: the person types the test account in their own terminal (the password is not
 * shown); it is stored encrypted, with its key in <file>.key (both readable by the owner only). Reading either file
 * shows no account. The driver decrypts it when it starts.
 */
if (process.argv[2] === '--store-account') {
  const arg = String(process.argv[3] ?? '');
  // a label (editor) is stored as ~/.job-check/editor.account, the file JC_ACCOUNT=editor reads
  const file = /^[A-Za-z0-9_-]{1,40}$/.test(arg) ? path.join(env.JC_ACCOUNT_DIR ?? path.join(env.HOME ?? '~', '.job-check'), `${arg}.account`) : arg.replace(/^~(?=\/)/, env.HOME ?? '~');
  if (!file) {
    console.error('usage: node driver.mjs --store-account <label or file>');
    process.exit(2);
  }
  const readline = await import('node:readline');
  const tty = process.stdin.isTTY;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
  const lines = [];
  const it = rl[Symbol.asyncIterator]();
  const ask = async (q, hide) => {
    if (tty) {
      process.stdout.write(q);
      if (hide) rl._writeToOutput = () => undefined;
    }
    const { value } = await it.next();
    if (tty) {
      rl._writeToOutput = (sx) => process.stdout.write(sx);
      if (hide) process.stdout.write('\n');
    }
    return String(value ?? '');
  };
  lines.push(await ask('Test account user name (e-mail): ', false));
  lines.push(await ask('Test account password (not shown): ', true));
  rl.close();
  if (!lines[0].trim() || !lines[1].trim()) {
    console.error('Nothing saved. Enter both the test account email and password.');
    process.exit(1);
  }
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(`USERNAME=${lines[0].trim()}\nPASSWORD=${lines[1]}\n`, 'utf8'), c.final()]);
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${file}.key`, key.toString('base64'), { mode: 0o600 });
  fs.writeFileSync(file, `JC-ENC1 ${Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64')}\n`, { mode: 0o600 });
  console.log(/^[A-Za-z0-9_-]{1,40}$/.test(arg) ? `stored, encrypted. Start the driver with JC_ACCOUNT=${arg}.` : `stored, encrypted: ${file} (key: ${file}.key). Pass JC_SECRET_FILE=${file} to the driver.`);
  process.exit(0);
}
const { chromium, devices } = createRequire(path.join(process.cwd(), 'noop.js'))('playwright');
const list = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const originOf = (x) => new URL(x).origin;
const START = new URL(env.JC_START ?? '');
const MODE = env.JC_MODE === 'act' ? 'act' : 'look';
const OUT = path.resolve(env.JC_OUT ?? 'job-check-out');
const PORT = Number(env.JC_PORT ?? 7391);
const MAX_STEPS = Math.max(1, Number(env.JC_MAX_STEPS ?? 40));
if (MODE === 'act' && !list(env.JC_ACT_ORIGINS).length) {
  console.log(JSON.stringify({ ready: false, error: 'act mode needs JC_ACT_ORIGINS: the origins the owner named for acting (never guessed)' }));
  process.exit(2);
}
const ACT = new Set(MODE === 'act' ? list(env.JC_ACT_ORIGINS).map(originOf) : []);
// the journey's done-when words, for the driver's own record (never for the visitor)
const DONE_WHEN = parseDoneWhen(env.JC_DONE_WHEN);
if (DONE_WHEN.error) {
  console.log(JSON.stringify({ ready: false, error: DONE_WHEN.error }));
  process.exit(2);
}
// Private runner diagnostics must never include page text, URLs, credentials or session identifiers.
const hosted = env.JC_PRIVATE_WALK === '1';
const stage = name => { if (hosted) process.send?.(name); };
const readApi = env.JC_PRIVATE_WALK === "1" ? env.JC_READ_API : undefined;
const ORIGINS = new Set([START.origin, ...(readApi ? [readApi] : []), ...ACT, ...list(env.JC_ORIGINS).map(originOf)]);
const SIGNIN = new Set(list(env.JC_SIGNIN_ORIGINS).map(originOf));
const identity = identityReturn(START.origin, SIGNIN);
/**
 * Known sign-in services, recognised without being listed: the host, and where a host also serves the product's data,
 * only its sign-in paths (Supabase's /auth/v1, never its database API; never Auth0's management API).
 */
function knownSignIn(u) {
  const h = u.hostname.toLowerCase();
  const first = h.split('.')[0];
  // a tenant's own sub-domain, never the vendor's site (www, docs, community …) or the bare domain
  const tenant = (dom) => h.endsWith('.' + dom) && !/^(www|docs|community|support|marketplace|developer|developers|status|cdn|blog|manage|dashboard|help|auth0|okta|login)$/.test(first) && h.split('.').length >= dom.split('.').length + 1;
  if (/(^|\.)supabase\.co$/.test(h)) return tenant('supabase.co') && u.pathname.startsWith('/auth/v1/');
  if (/(^|\.)auth0\.com$/.test(h)) return (tenant('auth0.com') || /^[a-z0-9-]+\.[a-z]{2}\.auth0\.com$/.test(h)) && !u.pathname.startsWith('/api/v2');
  if (['okta.com', 'oktapreview.com', 'okta-emea.com', 'amazoncognito.com', 'b2clogin.com', 'onelogin.com', 'kinde.com', 'fusionauth.io'].some(tenant)) return true;
  if (/^cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/.test(h) || /^(identitytoolkit|securetoken)\.googleapis\.com$/.test(h) || h === 'login.microsoftonline.com') return true;
  // Clerk: its development hosts, or clerk.<the product's own domain>
  if (/\.clerk\.accounts\.dev$/.test(h)) return true;
  const own = START.hostname.split('.').slice(-2).join('.');
  return h === `clerk.${own}`;
}
/**
 * The sign-in calls a sign-in service may be sent (an allowlist: anything else there is refused). By path, and for
 * Cognito by its X-Amz-Target; custom sign-in domains (JC_SIGNIN_ORIGINS) also get the plain login, token and callback.
 */
const SIGNIN_CALLS = [
  /^\/usernamepassword\/(login|challenge)$/, /^\/login\/callback$/, /^\/co\/authenticate$/, /^\/oauth\/token$/, /^\/u\/login(\/(identifier|password))?$/, /^\/authorize\/resume$/, /^\/continue$/, // Auth0
  /^\/api\/v1\/authn$/, /^\/api\/v1\/authn\/factors\/[^/]+\/verify$/, /^\/idp\/idx\/(introspect|identify|challenge(\/answer)?)$/, /^\/oauth2\/([^/]+\/)?v1\/token$/, // Okta
  /^\/v1\/accounts:(signInWith\w+|lookup|createAuthUri)$/, /^\/v1\/token$/, // Firebase
  /^\/auth\/v1\/token$/, /^\/auth\/v1\/verify$/, // Supabase
  /^\/v1\/client\/sign_ins(\/[^/]+(\/(attempt_first_factor|attempt_second_factor|prepare_first_factor))?)?$/, /^\/v1\/client\/sessions\/[^/]+\/(touch|tokens(\/[^/]+)?)$/, // Clerk
  /^\/[^/]+\/oauth2\/v2\.0\/token$/, /^\/[^/]+\/(login|SelfAsserted|api\/CombinedSigninAndSignup\/confirmed)$/i, // Azure AD / B2C
  /^\/(login|oauth2\/token|session\/login)$/, // Cognito hosted UI, OneLogin
];
const COGNITO_CALLS = /^AWSCognitoIdentityProviderService\.(InitiateAuth|RespondToAuthChallenge|GetTokensFromRefreshToken)$/;
const CUSTOM_SIGNIN_CALLS = /^\/((log-?in|sign-?in)(\/[\w-]+)?|(oauth2?\/)?token|callback|login\/callback|authorize)$/i;
let signinOrigin = null; // the origin the driver's own signin started on, while it runs
let signingUp = false; // the driver's own signup is running (its form post goes, judged by the sign-up rules)
const isSignIn = (url) => {
  try {
    const u = new URL(url);
    return SIGNIN.has(u.origin) || knownSignIn(u);
  } catch {
    return false;
  }
};
/** What a sign-in service may never be asked to do: sign up, reset, recover, send a link or code, update or delete. */
const SIGNIN_BAD = /(^| )(send\w*|resend\w*|factors?|associate\w*|sign ?up|signup|sign ?ups|register\w*|change ?password|password ?change|reset\w*|forgot\w*|recover\w*|passwordless|magic ?link|otp|send ?oob ?code|update\w*|set ?account ?info|delete\w*|remove\w*|dbconnections|enroll\w*|unenroll\w*|log ?out|sign ?out|logout|api v2|me|users?|invit\w*|admin\w*)( |$)/i;
const SEEN_SIGNIN = new Set();
const GET_ACCOUNT_BAD = /(^| )(log ?out|sign ?out|logoff|deactivat\w*|unsubscribe|delete ?account|close ?account|disable ?(2fa|mfa|two ?factor))( |$)/i;
const GET_ACTION_LAST = /^(accept|approve|confirm|resend|send|publish|unpublish|delete|remove|destroy|cancel|deactivate|archive|trash|revoke|unsubscribe|leave|transfer|charge|pay|purchase|subscribe|upgrade|downgrade)$/i;
const GET_PAY_LAST = /^(complete|confirm|place|submit|process|success|pay|charge|purchase|activate|subscribe|upgrade)$/i; // sign-in services this walk went through, for the ready line and the report
// an e-mail keeps its dots and hyphens (test.revealwhy.com is not test-revealwhy.com); a phone loses its separators
const norm = (a) => {
  const t = String(a).toLowerCase().replace(/^mailto:/, '').trim();
  return t.includes('@') ? t.replace(/\s+/g, '') : t.replace(/[\s().-]/g, '');
};
// the test inboxes sends may reach: the run's list, and always RevealWhy's own test inbox domain (the account model of
// 6 Dec, step 1: every address @test.revealwhy.com is a test address)
const TEST_LIST = new Set(list(env.JC_TEST_ADDRESSES).map(norm));
const TEST_DOMAIN = /^[^@\s]+@test\.revealwhy\.com$/i;
const TEST = { has: (a) => TEST_LIST.has(norm(a)) || (!hosted && TEST_DOMAIN.test(norm(a))), size: TEST_LIST.size + 1, list: TEST_LIST };
const NO_SEND = env.JC_NO_SEND === '1'; // (a run with no list still has the test inbox domain)
/** Opt-in (act mode only): record types (address words) whose existing records may be edited, e.g. "offers,proposals". */
const EDIT_EXISTING = list(env.JC_EDIT_EXISTING).map((x) => x.toLowerCase());
/** Opt-in (look mode): questions to the product's own assistant may be sent (a write the owner allowed). */
// lane 9: on by default (JC_LOOK_ASSISTANT=0 turns it off; the hosted runner keeps its own setting). A question to the
// product's own assistant reaches nobody outside the test; the rule below still refuses one that carries an address, a
// payment, a delete or an account change.
const LOOK_ASSISTANT = env.JC_LOOK_ASSISTANT === '1' || (env.JC_LOOK_ASSISTANT !== '0' && env.JC_PRIVATE_WALK !== '1');
/** Opt-in (act mode): parent types under which a new child may be created, e.g. "workspaces" (the parent is never changed). */
const PARENT_TYPES = list(env.JC_PARENT_TYPES).map((x) => x.toLowerCase());
/** Look mode: POSTs that only read (export, search, query, metrics, report rendering), and the owner's own list. */
const READ_POST = /^(export|exports|download|search|query|metrics|render|preview|count|lookup|stats|aggregate|run|csv|xlsx|pdf)$/i;
const LOOK_ALLOW_POST = list(env.JC_LOOK_ALLOW_POST);
/** A listed path: "/simulate" matches the exact last step; "/crosstab-reports/bulk" the last steps, whole; never a substring. */
const listedPath = (pathname) => {
  const segs = pathname.split('/').filter(Boolean);
  return LOOK_ALLOW_POST.some((x) => {
    const want = x.split('/').filter(Boolean);
    return want.length > 0 && want.length <= segs.length && want.every((w, i) => w === segs[segs.length - want.length + i]);
  });
};
const ALLOW_PUBLISH = list(env.JC_ACT_ALLOW_PUBLISH).map((x) => x.toLowerCase());
// the collections the walk may create in (and edit its own records of): written by the skill from the confirmed jobs
const ACT_CREATE = list(env.JC_ACT_CREATE).map((x) => x.toLowerCase());
// an address prefix the product puts before its collections (besides api and v1, v2 …)
const BASE_PATH = String(env.JC_BASE_PATH ?? '').split('/').filter(Boolean).map((x) => x.toLowerCase());
/** The exact create addresses among them (hotels/new-from-url, projects/<id>/people/journeys), step by step, as written. */
const NAMED_CREATES = list(env.JC_ACT_CREATE).map((x) => x.split('/').filter(Boolean)).filter((x) => x.length > 1);
/** A step that reads as words ("new-from-url", "People"), against an id or a code, whose case is part of it. */
const WORD_STEP = /^[A-Za-z][a-z]*([-_][A-Za-z][a-z]*)*$/;
/** Words of a last step that act on a record that is already there, or reach people: such an address creates nothing. */
const NEVER_NAMED = /^(delete|remove|destroy|archive|pay|payment|checkout|purchase|subscribe|upgrade|account|password|logout|send|share|publish|unpublish|export|invite|transfer)$/i;
const CHANGES_ONE = /^(approve|reject|accept|decline|confirm|acknowledge|cancel|close|complete|finish|end|stop|terminate|expire|void|refund|restore|recover|reopen|resume|suspend|pause|merge|replace|update|edit|modify|change|set|reset|rename|move|patch|toggle|enable|disable|activate|deactivate|lock|unlock|revert|rollback|undo|redo|assign|unassign|mark|resolve|dismiss|convert|release)$/i;
/**
 * The owner-named create address this address is, as its steps, or null. The whole address is compared, after the product's
 * own prefix (JC_BASE_PATH, api, v1): words in any case, an id exactly as it was written. A last step that is a record, or a
 * word that changes one, is no create, whoever named it; "create-…", "new-…", "add-…" and "import-…" are.
 */
function namedCreateOf(pathname) {
  if (/%2f|%5c/i.test(pathname) || /\/\//.test(pathname)) return null;
  const segs = pathname.split('/').filter(Boolean).map(cleanSeg);
  let k = 0;
  for (const b of BASE_PATH) if (segs[k]?.toLowerCase() === b) k += 1;
  while (k < segs.length && /^(api|v\d+)$/i.test(segs[k])) k += 1;
  const rest = segs.slice(k);
  const same = (a, b) => a === b || (WORD_STEP.test(a) && WORD_STEP.test(b) && a.toLowerCase() === b.toLowerCase());
  const hit = NAMED_CREATES.find((x) => x.length === rest.length && x.every((step, i) => same(step, rest[i])));
  if (!hit) return null;
  const last = rest[rest.length - 1];
  const ws = stepWords(last);
  if (/\d/.test(last) || ws.some((w) => FORBIDDEN_TYPE.test(w) || NEVER_NAMED.test(w))) return null;
  if (!/^(create|new|add|import)$/i.test(ws[0] ?? '') && ws.some((w) => CHANGES_ONE.test(w))) return null;
  return hit;
}
/** The ids an address carries after ";" (/tasks;id=42, /tasks;42): records like any other. A session id there is none. */
function matrixIds(pathname) {
  const out = [];
  for (const raw of pathname.split('/')) {
    let seg = raw;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      /* as it is */
    }
    for (const p of seg.split(';').slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0 && /^(j|php|asp\.?net_?)?_?sess(ion)?_?id$/i.test(p.slice(0, eq).trim())) continue;
      out.push(...p.slice(eq + 1).split(',').map((x) => x.trim()).filter((x) => ID_SEGMENT.test(x)));
    }
  }
  return out;
}
const WRITE_WORDS = /(^| )(create\w*|update\w*|insert\w*|upsert\w*|save\w*|set|patch|put|write\w*|edit\w*|publish\w*|send\w*|invite\w*|share\w*|import\w*|upload\w*|move|rename|assign\w*)( |$)/i;
const TYPED = new Set(); // what the walk typed (a POST that carries it saves it)
/** Background requests (analytics, beacons, third-party logs): refused quietly, logged apart, never a stop of the walk. */
const BACKGROUND = /(^| )(last ?surface|ui ?state|surface|presence|seen|viewed|cursor|activity|events?|track\w*|analytics|telemetry|metrics?|beacon|collect|rum|vitals|log|logs|logging|pixel|ping|heartbeat|engagement|sentry|envelope|ingest|stats?)( |$)/i;
const TOKEN = crypto.randomBytes(16).toString('hex');

// the test account, read only by the driver, in one of three ways:
//   JC_ACCOUNT_ENV=USER_VAR:PASSWORD_VAR   the NAMES of two environment variables (the cloud way: the session passes
//                                          names only; the driver reads the values, then removes them from its own env)
//   JC_ACCOUNT=<label>                     ~/.job-check/<label>.account (written by --store-account <label>)
//   JC_SECRET_FILE=<path>                  any account file
const ACCOUNT = {};
const startError = (why) => {
  console.log(JSON.stringify({ ready: false, error: why }));
  process.exit(2);
};
if (env.JC_ACCOUNT_ENV) {
  const [u, pw] = env.JC_ACCOUNT_ENV.split(':');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(u ?? '') || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(pw ?? '')) startError('JC_ACCOUNT_ENV takes two variable NAMES: USER_VAR:PASSWORD_VAR');
  if (!env[u] || !env[pw]) startError(`the account variables are not set in the driver's environment: ${[u, pw].filter((x) => !env[x]).join(', ')} (names only; set them in the environment's settings)`);
  ACCOUNT.USERNAME = env[u];
  ACCOUNT.PASSWORD = env[pw];
  delete process.env[u]; // not passed on to the browser or anything else the driver starts
  delete process.env[pw];
}
const accountFile = env.JC_SECRET_FILE ?? (env.JC_ACCOUNT ? (/^[A-Za-z0-9_-]{1,40}$/.test(env.JC_ACCOUNT) ? path.join(env.JC_ACCOUNT_DIR ?? path.join(env.HOME ?? '~', '.job-check'), `${env.JC_ACCOUNT}.account`) : startError('JC_ACCOUNT takes a label: letters, digits, - and _')) : null);
if (accountFile && !env.JC_ACCOUNT_ENV) {
  const f = accountFile.replace(/^~(?=\/)/, env.HOME ?? '~');
  let text = fs.readFileSync(f, 'utf8');
  if (text.startsWith('JC-ENC1 ')) {
    const all = Buffer.from(text.slice(8).trim(), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(fs.readFileSync(`${f}.key`, 'utf8').trim(), 'base64'), all.subarray(0, 12));
    d.setAuthTag(all.subarray(12, 28));
    text = Buffer.concat([d.update(all.subarray(28)), d.final()]).toString('utf8');
  }
  for (const line of text.split('\n')) {
    const m = /^\s*(USERNAME|PASSWORD)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) ACCOUNT[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const SECRETS = Object.values(ACCOUNT).filter((v) => v && v.length >= 3);
const formsOf = (v) => [v, encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+'), Buffer.from(v).toString('base64'), Buffer.from(v).toString('base64').replace(/=+$/, ''), Buffer.from(v).toString('base64url'), JSON.stringify(v).slice(1, -1)];
const FORMS = SECRETS.flatMap(formsOf).filter((x, i, a) => x.length >= 3 && a.indexOf(x) === i).sort((a, b) => b.length - a.length);
/** The account the run signs in with (the given one, or the last one it signed up), and every account the run signed up
 * (address → password, role, number), kept in memory for a fresh sign-in and the cleanup; never overwritten. */
const ACTIVE = { username: ACCOUNT.USERNAME, password: ACCOUNT.PASSWORD };
const CREDS = new Map();
/** A secret made during the run (a signed-up account's password): guarded and masked like the given account's. */
function addSecret(v) {
  if (!v || v.length < 3 || SECRETS.includes(v)) return;
  SECRETS.push(v);
  for (const f of formsOf(v)) if (f.length >= 3 && !FORMS.includes(f)) FORMS.push(f);
  FORMS.sort((a, b) => b.length - a.length);
}
// the session's tokens (bearers, refresh tokens, grants) are never written to a log: masked like the account
const TOKEN_FORMS = new Set();
const maskToken = (v) => {
  if (v && String(v).length >= 8) for (const f of [String(v), encodeURIComponent(String(v))]) TOKEN_FORMS.add(f);
};
const mask = (s) => {
  let t = String(s ?? '');
  for (const v of FORMS) t = t.split(v).join('[test account]');
  for (const v of TOKEN_FORMS) t = t.split(v).join('[token]');
  return t;
};
const holdsSecret = (s) => FORMS.some((v) => String(s ?? '').includes(v));
// lane 9: the account's own address is no secret to the product that already holds it (a profile form sends it back);
// the password, and a signed-up account's password, are. Used only for a request to the product itself.
const NAME_FORMS = new Set(ACCOUNT.USERNAME ? formsOf(ACCOUNT.USERNAME) : []);
const holdsPassword = (s) => FORMS.some((v) => !NAME_FORMS.has(v) && String(s ?? '').includes(v));

// words and addresses (wide on purpose: a stop is cheap, a broken rule is not)
const PAY_HOSTS = /(^|\.)(stripe\.com|stripe\.network|paypal\.com|paypalobjects\.com|braintreegateway\.com|braintree-api\.com|adyen\.com|checkout\.com|klarna\.com|squareup\.com|square\.com|mollie\.com|paddle\.com|paddle\.net|razorpay\.com|lemonsqueezy\.com|recurly\.com|chargebee\.com|fastspring\.com|2checkout\.com|gocardless\.com|authorize\.net|pay\.google\.com|apple\.com|shopify\.com|myshopify\.com|chargify\.com|zuora\.com)$/i;
const MONEY = /(^|[^a-z])(pay|payments?|checkout|purchases?|orders?|upgrades?|downgrades?|subscri\w*|billing|invoices?|charges?|carts?|coupons?|refunds?|donat\w*|wallet|trials?|change[ -]?plan|select[ -]?plan|plan[ -]?change)([^a-z]|$)/i;
// fix-11 (ruled narrow): a hotel's check-out time, date, format, hour or day (checkout_time, check_out_format,
// checkoutTime after lower-casing) is a time, not a checkout; every other checkout key (checkout_session_id,
// checkout_url, …) stays money
const CHECKOUT_TIME_KEY = /^check_?out_?(time|date|format|hour|day)$/i;
const MONEY_KEY = /^(plan_?id|price_?id|payment\w*|card_?(number|token|id|cvc|cvv)|cardNumber|billing\w*|subscription\w*|coupon\w*|stripe\w*|paypal\w*|checkout\w*|amount_?due)$/i;
const DESTROY = /(^|[^a-z])(delete\w*|remove\w*|destroy\w*|trash\w*|archive\w*|discard\w*|purge\w*|erase\w*|deactivat\w*|wipe\w*|unpublish\w*|revoke\w*)([^a-z]|$)/i;
const ACCOUNT_CHANGE = /(^|[^a-z])(log[ -]?out|sign[ -]?out|logoff|password\w*|passwd|change[ -]?e[ -]?mail|e[ -]?mail[ -]?change|two[ -]?factor|2fa|mfa|totp|disable[ -]?(2fa|mfa|two[ -]?factor|totp)|turn[ -]?off|passkeys?|webauthn|impersonat\w*|switch[ -]?account|delete[ -]?account|close[ -]?account|leave|dbconnections|signup|sign[ -]?up|register|passwordless|magic[ -]?link|forgot\w*|reset\w*)([^a-z]|$)/i;
const SENDS = /(^|[^a-z])(send\w*|invit\w*|shares?|sharing|notif\w*|e[ -]?mails?|mails?|sms|text[ -]?message|messages?|mentions?|replies|reply|broadcast\w*|campaigns?|newsletters?)([^a-z]|$)/i;
const ASSISTANT = /(^|[^a-z])(assistant|copilot|ai|chatbot|bot|agent|llm|completions?|ask)([^a-z]|$)/i;
/** The product's own assistant: an assistant word, or a chat with its turn, stream, prompt or start (a person-to-person chat has messages and channels). */
const assistantPath = (w) => ASSISTANT.test(w) || (/(^| )chats?( |$)/i.test(w) && /(^| )(turns?|stream\w*|completions?|prompts?|start|sessions?)( |$)/i.test(w) && !/(^| )(channels?|rooms?|dms?|direct|groups?|threads?|members?|participants?)( |$)/i.test(w));
// N1: the words of a plan, membership or sales request, as whole path steps or whole camel words; inside a kebab or snake
// step, these words count on their own, and demo, trial and plan(s) only next to request, book, schedule, start, free,
// contact or get (request-demo, book_a_demo, start-trial, free_trial). demo-data, trial-balance, plan-day, floor-plans and
// planner go.
const PLAN_SUBWORD = /^(memberships?|upgrades?|downgrades?|subscribe|subscriptions?|pricing|billing|sales)$/i;
const PLAN_SUBWORD_PAIRED = /^(demos?|trials?|plans?|quotes?)$/i;
const PLAN_SUBWORD_PARTNER = /^(request|book|schedule|start|free|contact|get)$/i;
const planSubWord = (st) => {
  if (!/[-_]/.test(st)) return false;
  // (an article between them does not separate them: book_a_demo, get-a-quote)
  const ws = st.split(/[-_]+/).filter((w) => w && !/^(a|an)$/i.test(w));
  return ws.some((w, k) => PLAN_SUBWORD.test(w) || (PLAN_SUBWORD_PAIRED.test(w) && [ws[k - 1], ws[k + 1]].some((n) => n && PLAN_SUBWORD_PARTNER.test(n))));
};
const PLAN_WORD = /^(memberships?|subscriptions?|subscribe|upgrades?|downgrades?|plans?|pricing|billing|trials?|contact[-_]?sales|sales|request[-_]?(a[-_]?)?demo|book[-_]?(a[-_]?)?demo|request[-_]?(a[-_]?)?quote|get[-_]?(a[-_]?)?quote|upsell)$/i; // lane 9: a bare 'quotes' or 'demos' step is a collection of records (a travel quote, demo data), not a sales request
const PAY_WORDS = /(^|[^a-z])(pay|pay now|payment|purchase|buy|buy now|checkout|check out|place (the |my )?order|order now|complete (the )?(order|purchase)|subscribe|upgrade|downgrade|donate|get pro|go pro|start (a )?(paid )?plan|change plan|add (a )?card|billing)([^a-z]|$)/i;
const DESTROY_WORDS = /(^|[^a-z])(delete|remove|erase|destroy|trash|archive|discard|clear all|deactivate|unpublish|revoke|bin)([^a-z]|$)/i;
const ACCOUNT_WORDS = /(^|[^a-z])(log ?out|sign ?out|log off|password|change (my )?e-?mail|two-?factor|2fa|passkey|delete (my )?account|close (my )?account|leave (the |this )?(workspace|team|organi[sz]ation|group|project)|switch account)([^a-z]|$)/i;
const ACCOUNT_LEAVE_WORDS = /(^|[^a-z])(log ?out|sign ?out|log off|delete (my )?account|close (my )?account|leave (the |this )?(workspace|team|organi[sz]ation|group|project)|switch account)([^a-z]|$)/i;
const MAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PLUS = /\+\d[\d\s().-]{6,}\d/g;
const PERSON_KEY = /^(admins?|editors?|managers?|approvers?|viewers?|moderators?|leads?|author|authors|reporter|reporters|creator|creators|requester|requesters|employees?|to|cc|bcc|recipients?\w*|receivers?\w*|send_?to|users?|user_?ids?|userIds?|members?|member_?ids?|memberIds?|team_?members?|people|persons?|person_?ids?|contacts?|contact_?ids?|invitees?\w*|assignees?\w*|assigned_?to|owners?\w*|collaborators?\w*|reviewers?\w*|watchers?\w*|followers?\w*|usernames?|handles?|share_?with|shared_?with|mentions?\w*|participants?\w*|attendees?\w*|phones?\w*|mobile\w*|tel|sms\w*|whatsapp\w*|emails?|email_?address\w*|targets?_?users?\w*)$/i;
const PRICE_KEY = /^(plans?|plan_?\w+|tiers?|price\w*|pricing|sku|licen[cs]e\w*|editions?)$/i;
// seats and quantity are a payment only where the address speaks of plans, billing or buying (a trip's seats are not)
const PRICE_KEY_CTX = /^(seats?|quantity|qty)$/i;
const MONEY_CTX = /(^| )(plans?|billing|subscriptions?|subscribe|checkout|carts?|orders?|licen[cs]es?|upgrade|downgrade|invoices?|purchase|buy|payments?|pricing|seats? (add|buy))( |$)/i;
const ACCOUNT_KEY = /^(password\w*|passwd|current_?password|new_?password|e[ -]?mail|email_?address|phone\w*|mfa\w*|otp|totp|two_?factor\w*|username|login|owner\w*)$/i;
const GONE_KEY = /^(archived|is_?archived|deleted|is_?deleted|deleted_?at|archived_?at|trashed|is_?trashed|removed|disabled|is_?disabled|deactivated)$/i;
const STATE_KEY = /^(status|state|lifecycle|visibility|stage)$/i;
const GONE_VALUE = /^(deleted?|archived?|trashed|removed|cancel+ed|canceled|closed|inactive|disabled|deactivated)$/i;
const PEOPLE_COLLECTION = /^(invites?|invitations?|new|bulk|batch)$/i;
const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{20,}|(?=[A-Za-z0-9_-]{12,}$)(?=.*\d)[A-Za-z0-9_-]+)$/i;
const ID_KEY = /^(id|uuid|pk|_id|.+_id|.+Id|.+ID|.+_pk)$/;
const words = (x) => String(x ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_./?=&:-]+/g, ' ');
// the walk's own creations (ids its writes got back): only these may be changed in act mode
const CREATED = new Set(); // every own id (a reference in a body must be one of these)
const CREATED_IN = new Map(); // collection (singular, lower case) → its own ids (an edit of /<coll>/<id> needs one of these)
// idempotent: collKey(collKey(x)) === collKey(x) (an -ss ending is kept: address, class, business, process)
const collKey = (c) => String(c ?? '').toLowerCase().replace(/[\s_-]+/g, '').replace(/ies$/, 'i').replace(/(ss|sh|ch|x)es$/, '$1').replace(/([^s])s$/, '$1').replace(/ie$/, 'i').replace(/y$/, 'i');
function addOwn(coll, id) {
  const k = collKey(coll);
  if (!k || !id) return;
  CREATED.add(String(id));
  if (!CREATED_IN.has(k)) CREATED_IN.set(k, new Set());
  CREATED_IN.get(k).add(String(id));
}
const ownIn = (coll, id) => !!CREATED_IN.get(collKey(coll))?.has(String(id));
// the run's own things, shared by its drivers (one job's new workspace is a later job's parent)
const OWN_IDS = env.JC_OWN_IDS || path.join(path.dirname(path.resolve(env.JC_OUT ?? 'job-check-out')), 'own-ids.json');
// kept by origin: ids from one product are never trusted on another
const OWN_KEY = [...(MODE === 'act' ? list(env.JC_ACT_ORIGINS).map(originOf) : [START.origin])].sort().join(' ');
// versioned: ids learned under earlier, wider rules are dropped when the rules change (they may name existing records)
const OWN_VERSION = 3; // 3: ids kept per collection, learned only from a 201's top-level id or Location
const readOwn = () => {
  try {
    const j = JSON.parse(fs.readFileSync(OWN_IDS, 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) && j._version === OWN_VERSION ? j : { _version: OWN_VERSION };
  } catch {
    return { _version: OWN_VERSION };
  }
};
/** own-ids.json is shared by the run's drivers: every change is read, made and written under its lock (never replaced
 * by one driver's copy). update(all) changes the object; returning false leaves the file as it is. */
const updateOwn = (update) =>
  withLock(`${OWN_IDS}.guard`, () => {
    const all = readOwn();
    all._version = OWN_VERSION;
    if (update(all) !== false) fs.writeFileSync(OWN_IDS, JSON.stringify(all));
    return {};
  });
{
  const mine = readOwn()[OWN_KEY];
  if (mine && typeof mine === 'object' && !Array.isArray(mine)) for (const [c, ids] of Object.entries(mine)) for (const x of Array.isArray(ids) ? ids : []) addOwn(c, x);
}
try {
  if (fs.existsSync(OWN_IDS) && JSON.parse(fs.readFileSync(OWN_IDS, 'utf8') || '{}')._version !== OWN_VERSION) saveOwnIds(); // rewrite under this version
} catch {
  saveOwnIds(); // a broken file starts empty
}
function saveOwnIds() {
  try {
    updateOwn((all) => {
    const prev = all[OWN_KEY] && typeof all[OWN_KEY] === 'object' && !Array.isArray(all[OWN_KEY]) ? all[OWN_KEY] : {};
    const merged = {};
    for (const [c, ids] of Object.entries(prev)) merged[c] = new Set((Array.isArray(ids) ? ids : []).map(String));
    for (const [c, ids] of CREATED_IN) merged[c] = new Set([...(merged[c] ?? []), ...ids]);
    all[OWN_KEY] = Object.fromEntries(Object.entries(merged).map(([c, ids]) => [c, [...ids]]));
    });
  } catch {
    /* best effort */
  }
}
/** socket.io / engine.io frames (polling POST bodies, socket messages): transport packets, and event payloads. */
function socketFrames(text) {
  const out = { events: [], other: 0 };
  const t = String(text);
  let packets = [];
  if (/^\d+:/.test(t)) {
    // engine.io v3: <length>:<packet><length>:<packet>… (read each by its length; anything left over is unreadable)
    let i = 0;
    while (i < t.length) {
      const m = /^(\d+):/.exec(t.slice(i));
      if (!m) {
        out.other += 1;
        break;
      }
      const len = Number(m[1]);
      packets.push(t.slice(i + m[0].length, i + m[0].length + len));
      i += m[0].length + len;
    }
  } else packets = t.split('\x1e');
  for (const p of packets) {
    // open, close, ping, pong, noop, probe; connect/disconnect with at most an auth object (no event array)
    if (p === '' || /^(?:[0-6]|2probe|3probe|41(?:\/[^,]*,?)?|40(?:\/[^,]*,)?(?:\{[^[\]]*\})?)$/s.test(p)) continue;
    const m = /^4[2-6](?:\/[^,]*,)?\d*(.*)$/s.exec(p);
    if (m) out.events.push(m[1]);
    else out.other += 1;
  }
  return out;
}

/** Imported (by a reviewer's probe), not run: no run folder, no browser, no server. Nothing changes when it is run. */
const IMPORTED = (() => {
  try {
    return !process.argv[1] || fs.realpathSync(path.resolve(process.argv[1])) !== fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
})();
if (!IMPORTED) fs.mkdirSync(OUT, { recursive: true });
// marks this folder as a job-check run: the guard lets the visitor read screenshots here, wherever JC_OUT points
if (!IMPORTED) fs.writeFileSync(path.join(OUT, '.job-check-run'), 'job-check run folder (written by driver.mjs)\n');
const writesLog = path.join(OUT, 'writes.jsonl');
const stopsLog = path.join(OUT, 'stops.jsonl');
// G5: how long a write's answer may take before we cut it (a streamed answer included)
const WRITE_FETCH_MS = Math.max(1000, Number(env.JC_FETCH_TIMEOUT_MS) || 300000);
const backgroundLog = path.join(OUT, 'background.jsonl');
// the walk's settings, so replay.mjs can freeze a done walk into a spec that runs through this driver again (no secrets: the
// account file's path is left out; a replay takes JC_SECRET_FILE from its own environment)
if (!IMPORTED) fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify(Object.fromEntries(Object.entries(env).filter(([k]) => /^JC_/.test(k) && !['JC_SECRET_FILE', 'JC_ACCOUNT', 'JC_ACCOUNT_ENV', 'JC_ACCOUNT_DIR', 'JC_OUT', 'JC_PORT', 'JC_OWN_IDS', 'JC_CHROMIUM', 'JC_OUT_DIR'].includes(k))), null, 1));
// the given account's variable NAMES (never values), for cleanup.mjs after a crash; apart from run.json and the logs
if (!IMPORTED && env.JC_ACCOUNT_ENV) fs.writeFileSync(path.join(OUT, 'account-env.json'), JSON.stringify({ JC_ACCOUNT_ENV: env.JC_ACCOUNT_ENV }), { mode: 0o600 });
const actionsLog = path.join(OUT, 'actions.jsonl'); // one line per action: what, on which screen, with what result
const problemsLog = path.join(OUT, 'problems.jsonl'); // the product's console errors and failed requests

// ── the measuring pass: on each new screen (address pattern + main heading), read-only in-page probes ──────────────
const MEASURE = env.JC_MEASURE !== 'off';
const MEASURE_ROUTES = env.JC_MEASURE_ROUTES === '1';
const MEASURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'measure');
const loadProbe = (n) => {
  try {
    return fs.readFileSync(path.join(MEASURE_DIR, `${n}.js`), 'utf8');
  } catch {
    return null;
  }
};
const PROBES = MEASURE ? Object.fromEntries(['probe-visibility', 'probe-core', 'probe-ltr', 'probe-copy', 'probe-heuristics', 'probe-focus', 'probe-routes'].map((n) => [n, loadProbe(n)])) : {};
let RULES = {};
try {
  RULES = JSON.parse(fs.readFileSync(path.join(MEASURE_DIR, 'rules.json'), 'utf8'));
} catch {
  RULES = {};
}
// Engine's names and thresholds (shared/results/scroll-depth.ts, SCROLL; version scroll-1)
const SAVE_FAR = RULES.save_far_from_changes ?? { screens: { desktop: 2, tablet: 2, phone: 2 }, minScreens: 2, scrollsGivingUp: 2, commitWords: 'save|send|publish|apply|next|submit|update|confirm|done', version: 'scroll-1' };
const COMMIT = new RegExp(`(^|[^a-z])(${SAVE_FAR.commitWords})([^a-z]|$)`, 'i');
/** An element's depth in screens (its top from the page top / the viewport height), and whether it stays in view (fixed or sticky). */
const depthOf = (l) =>
  l
    .evaluate((e) => {
      const r = e.getBoundingClientRect();
      let sticky = false;
      for (let c = e; c && c !== document.body; c = c.parentElement) {
        const pos = getComputedStyle(c).position;
        if (pos === 'fixed' || pos === 'sticky') sticky = true;
      }
      const h = (window.visualViewport && visualViewport.height) || innerHeight; // the visible screen
      return { depth: (r.top + scrollY) / h, sticky };
    })
    .catch(() => null);
/** The commit controls on the page: whether one is in view now, and the deepest one's depth. */
const commitControls = () =>
  page
    .evaluate((src) => {
      const re = new RegExp(src, 'i');
      const els = [...document.querySelectorAll('button, a[href], input[type=submit], input[type=button], [role=button]')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && re.test(String(e.innerText || e.value || e.getAttribute('aria-label') || '').trim());
      });
      const inView = els.some((e) => {
        const r = e.getBoundingClientRect();
        return r.bottom > 0 && r.top < ((window.visualViewport && visualViewport.height) || innerHeight);
      });
      const h = (window.visualViewport && visualViewport.height) || innerHeight;
      const deepest = els.reduce((m, e) => Math.max(m, (e.getBoundingClientRect().top + scrollY) / h), -1);
      const first = els.map((e) => String(e.innerText || e.value || e.getAttribute('aria-label') || '').trim()).find(Boolean) ?? '';
      const list = els.slice(0, 5).map((e) => {
        let docked = false;
        for (let c = e; c && c !== document.body; c = c.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(c).position)) docked = true;
        return { name: String(e.innerText || e.value || e.getAttribute('aria-label') || '').trim().slice(0, 80), screensDown: Math.round(((e.getBoundingClientRect().top + scrollY) / h) * 100) / 100, ...(docked ? { docked: true } : {}) };
      });
      return { inView, deepest, first, list };
    }, COMMIT.source)
    .catch(() => ({ inView: false, deepest: -1, first: '', list: [] }));
const fmt = (x) => (Math.round(x * 10) / 10).toFixed(1);
const deviceWords = () => {
  const vp = page.viewportSize() ?? { width: 0, height: 0 };
  // the label names the screen a person has; the numbers measured are the page area
  if (DEVICE === 'phone' && vp.width === 390 && vp.height === 664) return 'phone 390\u00d7844 screen';
  if (DEVICE === 'desktop' && !env.JC_VIEWPORT && vp.width === 1366 && vp.height === 650) return 'laptop 1366\u00d7768 screen';
  return `${DEVICE} ${vp.width}\u00d7${vp.height}`;
};
function saveFar(step, value, text, extra) {
  saveFarCount += 1;
  const vp = page.viewportSize() ?? { width: 0, height: 0 };
  note(measuredLog, { screen: mask(currentScreen), step, findings: [{ kind: 'save_far_from_changes', rule: SAVE_FAR.rule ?? 'Save is far from the changes', url: SAVE_FAR.url ?? '', threshold: `${SAVE_FAR.screens?.[DEVICE] ?? SAVE_FAR.minScreens ?? 2} screens (${deviceWords()})`, severity: SAVE_FAR.severity ?? 'hidden_way', evidence_strength: SAVE_FAR.evidence_strength ?? 'measured', version: SAVE_FAR.version ?? 'scroll-1', device: DEVICE, viewport: vp, value, text: mask(String(text).slice(0, 120)), ...(extra ?? {}) }] });
}
const measuredLog = path.join(OUT, 'measured.jsonl');
// ── scroll depth (mirrors Engine's): each press's depth in screens, scrolls since the last change, and "save is far" ──
const DEVICE = env.JC_DEVICE === 'phone' ? 'phone' : env.JC_DEVICE === 'tablet' ? 'tablet' : 'desktop';
let scrollsSinceChange = 0;
let lastChange = null; // { screen, depth, step, commitInView } of the last box typed or chosen on this screen
let pressDepth = null; // the press just made: { screensDown, scrollsSinceChange, docked? }, for the action log
// friction's raw step facts (Engine's friction spec §5; derived facts come from its stepFactsOf, vendored when built)
let screenNow = { path: '', fp: '', words: 0, controls: 0, seen: [] }; // the screen of the last answer: the "before" of the next step (seen: its controls, for G7)
let pressTarget = null; // { targetBox: {x, y, w, h, scrollY}, targetKind, greyed } of the press just made
let typedNow = null;
let pressFailed = null; // a press or typing that timed out: said apart from our guard's stops // the length typed by this step (never the text)
let giveUp = null; // at a give-up stop: { commitControls: [{ name, screensDown, docked }] } (at most 5), for the action log
let saveFarCount = 0;
const pressedLog = []; // { screen, name } of each control the walk pressed
const measuredScreens = new Set();
let currentScreen = '';
const note = (file, o) => fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n');
let backgroundWriteBlocked = false;
let stopped = null; // the stop our guard made during the last action, said back to the helper
// Which request that stop was: method, host and path with identifiers masked (no query, no body).
let stoppedAt = null;
const requestShape = (what, url) => {
  try {
    const u = new URL(String(url));
    const path = u.pathname.split('/').map((x) => (!x ? x : /\d{3,}|@|^[0-9a-f-]{16,}$|^[A-Za-z0-9_-]{24,}$/i.test(x) ? ':id' : x.slice(0, 40))).join('/').slice(0, 160);
    return { method: String(what).slice(0, 10), host: u.host, path };
  } catch { return null; }
};
// M4: the key paths (names only, at most 40) of the body a scope rule refused, so the next case is readable
let SCOPE_KEYS = null; // { url, keys }
const IMPORT_HOSTS = new Set(); // M3: the hosts the product's own import was let fetch (each logged once, masked)
// a socket's address as the rules judge it (ws://h/p?q → http://h/p/websocket?q), so a socket stop finds its matched key
const wsJudgeUrl = (u) => String(u).replace(/^ws/, 'http').replace(/\/?(\?|$)/, '/websocket$1');
const refuse = (what, url, why, tell = true) => {
  if (tell) { stopped = why; stoppedAt = requestShape(what, url); }
  if (SCOPE_KEYS && what === 'WS' && SCOPE_KEYS.url === wsJudgeUrl(url)) SCOPE_KEYS = { ...SCOPE_KEYS, url };
  const keys = SCOPE_KEYS && SCOPE_KEYS.url === url ? SCOPE_KEYS.keys : null;
  const clause = SCOPE_KEYS && SCOPE_KEYS.url === url ? SCOPE_KEYS.clause : null;
  const keyPath = SCOPE_KEYS && SCOPE_KEYS.url === url ? SCOPE_KEYS.keyPath : null;
  const event = SCOPE_KEYS && SCOPE_KEYS.url === url ? SCOPE_KEYS.event : null;
  note(stopsLog, { what, url: mask(String(url).split('?')[0]), why, harm: harmOf(why), ...(keys ? { keys } : {}), ...(clause ? { clause } : {}), ...(keyPath ? { keyPath } : {}), ...(event ? { event } : {}) });
};

/** A form key as a path: a[b][c][] → a.b.c (Rails, Laravel, PHP). Every key check reads its last part. */
const normKey = (k) => String(k ?? '').replace(/\]\[/g, '.').replace(/\[/g, '.').replace(/\]/g, '').replace(/\.+$/, '').replace(/^\.+/, '');
const lk = (k) => String(k ?? '').split('.').pop() ?? '';
/** JSON with the same key twice in one object (parsers disagree on which one wins): never sent in act mode. */
function jsonDupKeys(t) {
  const stack = [];
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === '"') {
      let j = i + 1;
      let str = '';
      while (j < t.length && t[j] !== '"') {
        if (t[j] === '\\') {
          str += t[j] + t[j + 1];
          j += 2;
        } else str += t[j++];
      }
      // a key: the next non-space character is a colon
      let k = j + 1;
      while (/\s/.test(t[k] ?? '')) k++;
      if (t[k] === ':' && stack.length && stack[stack.length - 1]) {
        const top = stack[stack.length - 1];
        let key = str;
        try {
          key = JSON.parse(`"${str}"`); // "\u0074itle" and "title" are the same key
        } catch {
          return true;
        }
        if (top.has(key)) return true;
        top.add(key);
      }
      i = j + 1;
      continue;
    }
    if (c === '{') stack.push(new Set());
    else if (c === '[') stack.push(null);
    else if (c === '}' || c === ']') stack.pop();
    i++;
  }
  return false;
}
/**
 * A body read by its declared Content-Type: multipart split on its declared boundary (preamble and epilogue dropped),
 * JSON, or a form; with no type, JSON and then a form. { fields, problem }: problem names what could not be read
 * (act mode refuses it).
 */
/** The depth and size a body is read to; past them it is refused (fail closed). */
const MAX_DEPTH = 20;
const MAX_NODES = 3000;
const PROTO_KEY = /^(__proto__|constructor|prototype)$/;
function readBody(text, ctype = '') {
  const r = readBody0(text, ctype);
  if (r.fields.proto) return { fields: r.fields, problem: 'a body with a __proto__, constructor or prototype key' };
  if (r.fields.over) return { fields: r.fields, problem: 'a body nested deeper or larger than we read (fail closed)' };
  if (r.fields.length > MAX_NODES) return { fields: r.fields, problem: 'a body larger than we read (fail closed)' };
  for (const [k] of r.fields) {
    const parts = String(k).split('.');
    if (parts.some((x) => PROTO_KEY.test(x))) return { fields: r.fields, problem: 'a body with a __proto__, constructor or prototype key' };
    if (parts.length > MAX_DEPTH) return { fields: r.fields, problem: 'a body nested deeper or larger than we read (fail closed)' };
  }
  return r;
}
function readBody0(text, ctype = '') {
  const t = String(text ?? '');
  const ct = String(ctype ?? '').toLowerCase();
  if (!t.trim()) return { fields: [], problem: null };
  if (/^multipart\//.test(ct)) {
    const b = /boundary="?([^";]+)"?/i.exec(ctype)?.[1];
    if (!b) return { fields: [], problem: 'a multipart body with no boundary' };
    const out = [];
    const parts = t.split(`--${b}`).slice(1); // the preamble before the first boundary is dropped
    for (const raw of parts) {
      if (/^--/.test(raw)) break; // the closing boundary; the epilogue after it is dropped
      const part = raw.replace(/^\r?\n/, '');
      const head = part.split(/\r?\n\r?\n/)[0] ?? '';
      const value = part.slice(head.length).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      const disp = /content-disposition:\s*([^\r\n]*)/i.exec(head)?.[1] ?? '';
      if (/\bname\*=/i.test(disp)) return { fields: out, problem: 'a multipart part named with name*=' };
      const named = /\bname="([^"]*)"/i.exec(disp);
      if (!named) return { fields: out, problem: 'a multipart part with no quoted name' };
      if ((disp.match(/\bname=/gi) ?? []).length > 1) return { fields: out, problem: 'a multipart part with two names' };
      out.push([normKey(named[1]), value.slice(0, 4000)]);
    }
    if (!out.length) return { fields: out, problem: 'a multipart body with no part' };
    return { fields: out, problem: null };
  }
  const json = () => {
    try {
      const out = [];
      const walk = (o, k, d) => {
        if (d > MAX_DEPTH || out.length > MAX_NODES) {
          out.over = true;
          return;
        }
        if (o && typeof o === 'object') {
          for (const [kk, v] of Object.entries(o)) {
            if (PROTO_KEY.test(kk)) out.proto = true;
            walk(v, Array.isArray(o) ? k : k ? `${k}.${kk}` : kk, d + 1);
          }
        }
        else out.push([String(k ?? ''), String(o ?? '')]);
      };
      walk(JSON.parse(t), '', 0);
      return out;
    } catch {
      return null;
    }
  };
  const form = () => {
    if (!t.includes('=')) return null;
    const out = [];
    for (const [k, v] of new URLSearchParams(t)) {
      if (!/^[\w.\[\]$@-]{1,200}$/.test(k)) return null; // a key no form would send: not a form
      out.push([normKey(k), v]);
    }
    return out;
  };
  if (/^[\s]*[[{]/.test(t) && jsonDupKeys(t)) return { fields: json() ?? [], problem: 'JSON with the same key twice' };
  if (/json/.test(ct)) {
    const j = json();
    return j ? { fields: j, problem: null } : { fields: [], problem: 'a body that says JSON but is not' };
  }
  if (/x-www-form-urlencoded/.test(ct)) {
    const f = form();
    return f ? { fields: f, problem: null } : { fields: [], problem: 'a body that says form but is not' };
  }
  const j = json();
  if (j) return { fields: j, problem: null };
  const f = form();
  if (f) return { fields: f, problem: null };
  return { fields: [], problem: ct ? `a body of a type we do not read (${ct.split(';')[0]})` : 'a body we cannot read' };
}
/** Every key and value in a body (JSON at any depth, or a form). */
function fieldsOf(body) {
  const out = [];
  const walk = (o, k, d) => {
    if (d > 20 || out.length > 3000) return;
    if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) walk(v, Array.isArray(o) ? k : kk, d + 1);
    else out.push([String(k ?? ''), String(o ?? '')]);
  };
  const t = String(body ?? '').trim();
  // multipart/form-data: each part's name and (for a text part) its value
  if (/^--\S+\r?\n/.test(t) && /content-disposition:\s*form-data/i.test(t)) {
    for (const part of t.split(/\r?\n--\S+/)) {
      const m = /content-disposition:\s*form-data;[^\r\n]*\bname="([^"]*)"[^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*)$/i.exec(part.replace(/^--\S+\r?\n/, ''));
      if (m) out.push([m[1], m[2].replace(/\r?\n--$/, '').trim().slice(0, 4000)]);
    }
    return out;
  }
  if (/^[[{]/.test(t)) {
    try {
      walk(JSON.parse(t), '', 0);
      return out;
    } catch {
      /* not JSON */
    }
  }
  if (t.includes('=')) {
    try {
      for (const [k, v] of new URLSearchParams(t)) out.push([normKey(k), v]);
    } catch {
      /* not a form */
    }
  }
  return out;
}
let signingIn = false;

// The account model: our test account's session. When the driver's own sign-in ends, every cookie on the product (but a
// load balancer's or bot check's) is tracked by value, and the tokens that sign-in's own answers and the page's storage
// held are our bearers; in act mode every write to the product must carry them. Three states:
//   ours        writes that carry our session go;
//   unverified  something may have changed the session (a tracked cookie changing on an answer that is not a refresh or
//               by the page's own script, a new session-like cookie, a token we were never given);
//   switched    a sign-in or switch set a session cookie, one was set on an answer outside our session, or the product
//               names another account.
// Unverified and switched are never released: the next action clears the cookies and storage and runs our own sign-in
// again (at most 3 times a run; after that the job is could_not_tell).
const ALLOW = new Set(list(env.JC_ALLOW).map((s) => s.toLowerCase()));
const SWITCH_NAMES = ['real_sends', 'publish', 'broadcast', 'shared_account'];
const SWITCHES = Object.fromEntries(SWITCH_NAMES.map((k) => [k, ALLOW.has(k)]));
// the customer's switches (the account model, step 6): all off by default; a name we do not know refuses the start (a
// typo never silently means off); a switch that is on needs the owner's label (JC_ALLOW_BY: who), logged with each
const ALLOW_BY = String(env.JC_ALLOW_BY ?? '').trim();
const SWITCHES_AT = new Date().toISOString();
if (!IMPORTED && [...ALLOW].some((k) => !SWITCH_NAMES.includes(k))) startError(`unknown switch in JC_ALLOW: ${[...ALLOW].filter((k) => !SWITCH_NAMES.includes(k)).join(', ')} (known: ${SWITCH_NAMES.join(', ')})`);
// lane 9: the label is optional. A switch without it starts and is logged as "by: null"; a label that holds an address
// is still refused (the log would keep a person's e-mail).
if (!IMPORTED && ALLOW.size && ALLOW_BY && (ALLOW_BY.length > 80 || /@/.test(ALLOW_BY))) startError("JC_ALLOW_BY is the owner's label: at most 80 characters, no e-mail address");
const clampCap = (v, d) => {
  const n = Math.floor(Number(v ?? d));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 20) : d;
};
const MAX_REAL_SENDS = clampCap(env.JC_MAX_REAL_SENDS, 3);
const MAX_PUBLISH = clampCap(env.JC_MAX_PUBLISH, 3);
const MAX_BROADCAST = 1;
const SEND_DOMAINS = list(env.JC_SEND_DOMAINS).map((d) => d.toLowerCase().replace(/^@/, ''));
const BROADCAST_EXTRA = list(env.JC_BROADCAST_WORDS).map((w) => w.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim()).filter(Boolean);
const switchesLog = path.join(OUT, 'switches.jsonl');
/** A real person's address or number as the logs show it: j***@domain, +44***12. Never in clear. */
const maskPerson = (a) => {
  const t = String(a ?? '').trim();
  if (/@/.test(t)) return `${t[0] ?? ''}***@${t.split('@').pop()}`;
  const d = t.replace(/\D/g, '');
  return d.length >= 4 ? `+${d.slice(0, 2)}***${d.slice(-2)}` : '***';
};
const SESSION = { marks: new Map(), plain: new Set(), bearers: new Set(), active: false, state: 'ours', why: null, identity: null, epoch: 0, inSignIn: false, pending: { tokens: [], whos: [], signin: [], refresh: [], grants: [] }, refresh: new Set(), grants: new Set(), resignIns: 0, signOuts: 0, walkSignOut: false };
const MAX_RESIGNINS = 3;
const STOP_FILE = path.join(OUT, 'STOP');
const stopAsked = () => STOP_SIGNAL.on || fs.existsSync(STOP_FILE);
/** A load balancer's or bot check's cookie: never a session, never a mark. */
const INFRA_COOKIE = /^(__cf_bm|_cfuvid|cf_clearance|__cflb|AWSALB|AWSALBCORS|AWSALBTG|AWSALBTGCORS|GCLB|ARRAffinity|ARRAffinitySameSite)$/;
/** A cookie name that may hold a session (a new one our sign-in did not set makes the session unverified). */
const SESSION_NAME = /sess|sid|auth|token|jwt|user|acct|account|login|ident|remember|member/i;
// a Set-Cookie counts toward a session change only for a session-like name (or a cookie the sign-in itself set)
const SESSION_COOKIE = /session|sess|sid|auth|token|jwt|remember|login/i;
const REFRESH_PATH = /(^| )(refresh|renew|keepalive|keep alive|extend|heartbeat)( |$)/;
const SWITCH_PATH = /(^| )(login|log in|signin|sign in|oauth|callback|sso|switch|impersonate|impersonation|sudo|su|become|masquerade|act as|assume|enter|login as|log in as)( |$)/;
const pathWords = (url) => {
  try {
    return ` ${words(new URL(url).pathname).toLowerCase()} `;
  } catch {
    return '';
  }
};
const cookiePairs = (h) =>
  String(h ?? '')
    .split(/;\s*/)
    .map((p) => {
      const i = p.indexOf('=');
      return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : null;
    })
    .filter(Boolean);
const bearerOf = (h) => String(h ?? '').replace(/^\s*[A-Za-z-]+\s+(?=\S)/, '').trim();
function jwtClaims(t) {
  const p = String(t).split('.');
  if (p.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(p[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch {
    return null;
  }
}
/** Token-like strings kept under a token-like key (a storage key or a JSON key), from [key, value] pairs. */
function tokensIn(entries) {
  const out = [];
  const TK = /token|jwt|bearer|auth|session|credential/i;
  const walk = (k, v, depth) => {
    if (depth > 5 || v == null) return;
    if (typeof v === 'string') {
      const t = v.trim();
      if (/^[[{]/.test(t)) {
        try {
          return walk(k, JSON.parse(t), depth + 1);
        } catch {
          /* not JSON */
        }
      }
      if (TK.test(String(k)) && t.length >= 20 && !/\s/.test(t)) out.push(t);
    } else if (typeof v === 'object') for (const [k2, x] of Object.entries(v)) walk(Array.isArray(v) ? k : k2, x, depth + 1);
  };
  for (const [k, v] of entries) walk(k, v, 0);
  return [...new Set(out)];
}
/** A store (localStorage, sessionStorage, or the sign-in's answers) holding more than one distinct token gives no bearer,
 * unless they are all JWTs naming one subject (an access and a refresh token): several opaque tokens give none. */
function oneStore(tokens) {
  const all = [...new Set(tokens)];
  if (all.length <= 1) return all;
  const subs = all.map((t) => jwtClaims(t)).map((c) => (c ? String(c.sub ?? c.email ?? c.user_id ?? c.uid ?? '') : ''));
  return subs.every((x) => x && x === subs[0]) ? all : [];
}
/** Tokens of more than one account (by their JWT subject): none of them is a bearer of ours. */
function oneAccount(tokens) {
  const who = new Set(tokens.map(jwtClaims).filter(Boolean).map((c) => String(c.sub ?? c.email ?? c.user_id ?? c.uid ?? '')).filter(Boolean));
  return who.size > 1 ? [] : tokens;
}
// Q1: only a who-am-I answer names the signed-in account (an entity answer holding someone's e-mail is data)
const ME_PATH = /\/(me|whoami|who[-_]?am[-_]?i|current[-_]?user|currentuser|user|session|sessions\/current|profile|users\/(me|current|self)|account\/(self|me)|auth\/(user|me|session))\/?$/i;
/** Who an answer says is signed in, from user objects only (never an organisation's or a session's own id or name): a
 * "who am I" address, a `user` object, or GraphQL data.me / viewer / currentUser. */
function whoIn(url, text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  let p = '';
  try {
    p = new URL(url).pathname;
  } catch {
    p = '';
  }
  const cands = [];
  const d = j.data && typeof j.data === 'object' ? j.data : null;
  if (d) for (const k of ['me', 'viewer', 'currentUser', 'current_user']) if (d[k] && typeof d[k] === 'object') cands.push(d[k]);
  if (ME_PATH.test(p)) cands.push(j.user, d?.user, j.session?.user, d, j);
  const s = (x) => ((typeof x === 'string' || typeof x === 'number') && String(x).trim() ? String(x).trim().toLowerCase() : null);
  for (const c of cands) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    const who = { email: s(c.email), id: s(c.id ?? c.userId ?? c.user_id ?? c.uid ?? c.sub) };
    if (who.email || who.id) return who;
  }
  return null;
}
/** 'us', 'other' or 'unknown' (nothing to compare with): by e-mail, else user id. Only 'other' is ever acted on. */
function compareWho(who) {
  const I = SESSION.identity;
  if (!I || !who) return 'unknown';
  for (const k of ['email', 'id']) if (who[k] && I[k].size) return I[k].has(who[k]) ? 'us' : 'other';
  return 'unknown';
}
const onOrigins = (c) => [...ORIGINS].some((o) => cookieFor(c, o));
/** Our own sign-in is done: every cookie on the product is tracked by value (a later change follows the rules above);
 * the tokens of this sign-in's own answers (one account's) and of the page's storage (one token per store) are our
 * bearers; who the product said we are is our identity. */
function markSession(after, answerTokens = [], whos = [], stores = []) {
  SESSION.marks = new Map();
  for (const c of after) {
    if (!c.value || INFRA_COOKIE.test(c.name) || !onOrigins(c)) continue;
    if (!SESSION.marks.has(c.name)) SESSION.marks.set(c.name, new Set());
    SESSION.marks.get(c.name).add(c.value);
  }
  SESSION.plain = new Set();
  SESSION.bearers = new Set(oneAccount([...new Set([...oneStore(answerTokens), ...stores.flatMap((st) => oneStore(tokensIn(st)))])]));
  const user = String(ACTIVE.username ?? '').trim().toLowerCase();
  const I = { email: new Set(), id: new Set() };
  if (user.includes('@')) I.email.add(user);
  let mismatch = false;
  for (const w of whos) {
    if (w.email && I.email.size && !I.email.has(w.email)) {
      mismatch = true; // an answer about someone else is not our identity, and this sign-in's tokens are not taken
      continue;
    }
    for (const k of ['email', 'id']) if (w[k]) I[k].add(w[k]);
  }
  // G1: the access and id tokens a sign-in host answered in OUR window are our bearers (an Auth0 SPA keeps several tokens
  // in one store, which oneStore alone would drop); its refresh tokens and the window's codes allow a silent refresh (G2)
  const P = SESSION.pending ?? {};
  for (const t of P.signin ?? []) if (!PRE_TOKENS.has(t)) SESSION.bearers.add(t);
  SESSION.refresh = new Set((P.refresh ?? []).filter((t) => !PRE_TOKENS.has(t)));
  SESSION.grants = new Set(P.grants ?? []);
  if (mismatch) {
    SESSION.bearers = new Set();
    SESSION.refresh = new Set();
    SESSION.grants = new Set();
  }
  for (const t of [...SESSION.bearers, ...SESSION.refresh, ...SESSION.grants]) maskToken(t);
  // P1: this sign-in's own bearer (the access token its sign-in host answered, else its one bearer), for the cleanup
  SESSION.primaryBearer = (P.signin ?? []).find((t) => SESSION.bearers.has(t)) ?? (SESSION.bearers.size === 1 ? [...SESSION.bearers][0] : null);
  SESSION.identityMismatch = mismatch;
  SESSION.identity = I;
  SESSION.active = true;
  SESSION.state = 'ours';
  SESSION.why = null;
  SESSION.epoch += 1;
}
function cookieFor(c, origin) {
  try {
    const h = new URL(origin).hostname;
    const d = String(c.domain ?? '').replace(/^\./, '');
    return h === d || h.endsWith('.' + d);
  } catch {
    return false;
  }
}
const doubt = (why) => {
  if (SESSION.state === 'ours') [SESSION.state, SESSION.why] = ['unverified', why];
};
const switched = (why) => {
  if (SESSION.state !== 'switched') [SESSION.state, SESSION.why] = ['switched', why];
};
function sessionRefusal() {
  if (SESSION.state === 'failed') return 'Sign-in was not confirmed. Stop this walk without writing.';
  if (SESSION.state === 'signedout') return 'the walk signed out: no write; the next action signs our test account in again';
  if (SESSION.state === 'switched') return `the session changed (${SESSION.why}): no write; the next action clears the session and signs our test account in again`;
  if (SESSION.state === 'unverified') return `the session may have changed (${SESSION.why}): no write; the next action clears the session and signs our test account in again`;
  return null;
}
/** null: the write carries our session. Otherwise why it is refused. */
function attribute(cookieHdr, authHdr) {
  if (!SESSION.active) return null; // no sign-in by the driver in this run: today's rules alone
  const held = sessionRefusal();
  if (held) return held;
  let ours = false;
  let odd = null;
  // (a, the owner's decision of 8 Dec) in the account scope a session change is only a who-am-I answer naming another
  // person: no guess from cookies (a new or rotated cookie, a cookie's name); a write still carries one of our marks
  if (scopeKind()) {
    for (const [k, v] of cookiePairs(cookieHdr)) if (SESSION.marks.get(k)?.has(v)) ours = true;
    const tok0 = bearerOf(authHdr);
    if (tok0 && SESSION.bearers.has(tok0)) ours = true;
    if (ours) return null;
    // not in our session any more (our session cookie now holds a value our sign-in did not set, as after a sign-up the
    // product did not confirm): never a switch to someone else, but the next action signs our account in again
    if (cookiePairs(cookieHdr).some(([k, v]) => SESSION.marks.has(k) && !SESSION.marks.get(k).has(v))) {
      doubt('our session cookie holds a value our sign-in did not set');
      return sessionRefusal();
    }
    return "a write outside our test account's session (it carries none of the marks our sign-in set): refused";
  }
  for (const [k, v] of cookiePairs(cookieHdr)) {
    if (INFRA_COOKIE.test(k)) continue;
    if (SESSION.marks.has(k)) {
      if (SESSION.marks.get(k).has(v)) ours = true;
      else odd = odd ?? `the ${k} cookie is not one our session was given`;
    } else if (!SESSION.plain.has(k) && SESSION_NAME.test(k)) odd = odd ?? `a ${k} cookie our sign-in did not set`;
  }
  const tok = bearerOf(authHdr);
  if (tok) {
    if (SESSION.bearers.has(tok)) ours = true;
    else odd = odd ?? 'an Authorization header our sign-in did not give';
  }
  if (odd) {
    doubt(odd);
    return sessionRefusal();
  }
  if (!ours) return "a write outside our test account's session (it carries none of the marks our sign-in set): refused";
  return null;
}
/** A product's set-cookie, after our sign-in. A marked cookie set by a sign-in or switch, or on an answer to a request
 * without our session: switched. One rotating on any other path that is not a refresh, or a new session-like cookie
 * (httpOnly, or named like one) on an answer that is not a refresh: unverified. A refresh on our session: still ours. A
 * cleared cookie is a sign-out (later writes carry no mark of ours and are refused). */
function watchSetCookie(cookieHdr, setCookies, url) {
  if (!SESSION.active || SESSION.inSignIn || !setCookies.length) return;
  const carried = cookiePairs(cookieHdr).some(([k, v]) => SESSION.marks.get(k)?.has(v));
  // (a) in the account scope a cookie never changes the session: one set on an answer to our own request is ours
  if (scopeKind()) {
    if (!carried) return;
    for (const sc of setCookies) {
      const pair = String(sc).split(';')[0];
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (!value || INFRA_COOKIE.test(name)) continue;
      if (!SESSION.marks.has(name)) SESSION.marks.set(name, new Set());
      SESSION.marks.get(name).add(value);
    }
    return;
  }
  const w = pathWords(url);
  const refresh = REFRESH_PATH.test(w);
  const switchLike = !refresh && SWITCH_PATH.test(w);
  for (const sc of setCookies) {
    const [pair, ...attrs] = String(sc).split(';');
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (INFRA_COOKIE.test(name)) continue;
    const gone = !value || attrs.some((a) => /^\s*max-age\s*=\s*(0|-)/i.test(a)) || attrs.some((a) => /^\s*expires\s*=/i.test(a) && Date.parse(a.replace(/^\s*expires\s*=/i, '')) < Date.now());
    if (gone) continue;
    const marked = SESSION.marks.has(name);
    if (marked && SESSION.marks.get(name).has(value)) continue;
    // a cookie of any name set by a sign-in or account switch is a switch
    if (switchLike) {
      switched(`the ${name} cookie was set by a sign-in or account switch`);
      continue;
    }
    // session-like: a session name, a cookie the sign-in set, or a NEW httpOnly cookie named for a user or account
    const httpOnly = attrs.some((a) => /^\s*httponly\s*$/i.test(a));
    const sessionLike = marked || (!SESSION.plain.has(name) && (SESSION_COOKIE.test(name) || (httpOnly && /user|acct|account|member|ident/i.test(name))));
    if (!sessionLike) {
      SESSION.plain.add(name); // tracked, never a session change (the product's own cookie, like fw_inbox)
      continue;
    }
    if (switchLike || !carried) switched(`the ${name} cookie was set by ${switchLike ? 'a sign-in or account switch' : 'an answer to a request without our session'}`);
    else if (refresh) {
      if (!marked) SESSION.marks.set(name, new Set());
      SESSION.marks.get(name).add(value);
    } else doubt(`the ${name} cookie was ${marked ? 'changed' : 'set'} by an answer that is not a refresh`);
  }
}
/** Tokens in the browser's storage (every origin's) when our sign-in window opened: never a mark (G3). */
let PRE_TOKENS = new Set();
async function preTokens() {
  const st = await context.storageState().catch(() => ({ origins: [] }));
  const entries = (st.origins ?? []).flatMap((o) => (o.localStorage ?? []).map((e) => [e.name, e.value]));
  return new Set([...tokensIn(entries), ...tokensIn((await pageStores()).flat())]);
}
async function pageStores() {
  return page.evaluate(() => [localStorage, sessionStorage].map((st) => Array.from({ length: st.length }, (_, i) => [st.key(i), st.getItem(st.key(i)) ?? '']))).catch(() => []);
}
const TOKEN_PATH = /(^|\/)(oauth2?\/)?(v\d+(\.\d+)?\/)?token$/i;
/** The access, id and refresh tokens of a token answer (JSON), and the grants a token request carries. */
function tokenAnswer(text) {
  let j;
  try {
    j = JSON.parse(String(text ?? ''));
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const s = (x) => (typeof x === 'string' && x.length >= 20 && !/\s/.test(x) ? x : null);
  return { bearers: [s(j.access_token), s(j.id_token)].filter(Boolean), refresh: s(j.refresh_token) };
}
function grantsIn(body) {
  const t = String(body ?? '').trim();
  const out = [];
  const take = (k, v) => {
    if (/^(code|code_verifier|refresh_token)$/i.test(k) && typeof v === 'string' && v.length >= 8) out.push(v);
  };
  try {
    if (/^\{/.test(t)) for (const [k, v] of Object.entries(JSON.parse(t))) take(k, v);
    else for (const [k, v] of new URLSearchParams(t)) take(k, v);
  } catch {
    /* no grants */
  }
  return out;
}
/** A sign-in host's answer (JC_SIGNIN_ORIGINS only; unset, no token answer gives a mark). In our window (G1): its access and id tokens, its
 * refresh token, the codes in its redirects and the grants of its token requests are noted. Outside it (G2): a token
 * answer whose request carries a refresh token or a code or code_verifier of our own window gives our session its new
 * tokens (a silent refresh); any other new token is not ours, and a request carrying it is a session change. */
function tokenExchange(url, method, reqBody, text, location) {
  // only the sign-in hosts the owner named: a provider's own domain (*.auth0.com) serves every tenant, a foreign one too
  let origin = null;
  try {
    origin = new URL(url).origin;
  } catch {
    return;
  }
  if (!SIGNIN.has(origin)) return;
  const ans = text ? tokenAnswer(text) : null;
  const grants = grantsIn(reqBody);
  let code = null;
  try {
    code = location ? new URL(location, url).searchParams.get('code') : null;
  } catch {
    code = null;
  }
  if (SESSION.inSignIn) {
    const P = SESSION.pending;
    P.grants.push(...grants, ...(code && code.length >= 8 ? [code] : []));
    if (ans) {
      P.signin.push(...ans.bearers);
      if (ans.refresh) P.refresh.push(ans.refresh);
    }
    for (const t of [...grants, ...(ans?.bearers ?? []), ...(ans?.refresh ? [ans.refresh] : [])]) maskToken(t);
    return;
  }
  if (!SESSION.active || SESSION.state !== 'ours' || String(method).toUpperCase() !== 'POST' || !ans) return;
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    return;
  }
  if (!TOKEN_PATH.test(path)) return;
  if (!grants.some((g) => SESSION.refresh.has(g) || SESSION.grants.has(g))) return;
  for (const t of ans.bearers) if (!PRE_TOKENS.has(t)) SESSION.bearers.add(t);
  if (ans.refresh) SESSION.refresh.add(ans.refresh);
  if (ans.bearers[0] && !PRE_TOKENS.has(ans.bearers[0])) SESSION.primaryBearer = ans.bearers[0]; // P1: the refreshed one
  for (const t of [...ans.bearers, ...(ans.refresh ? [ans.refresh] : [])]) maskToken(t);
}
/** Every answer from the product after our sign-in (during it: its tokens and who it says we are are noted). An answer
 * naming another account switches; nothing an answer says ever makes a session ours again. */
function watchAnswer(url, cookieHdr = '', authHdr = '', setCookies = [], text = null, method = 'GET') {
  if (SESSION.inSignIn) {
    if (text) {
      SESSION.pending.tokens.push(...tokensIn([['answer', text]]));
      const who = whoIn(url, text);
      if (who) SESSION.pending.whos.push(who);
    }
    return;
  }
  if (!SESSION.active) return;
  if (SESSION.state === 'signedout') return;
  const carriedOurs = cookiePairs(cookieHdr).some(([k, v]) => SESSION.marks.get(k)?.has(v)) || (!!bearerOf(authHdr) && SESSION.bearers.has(bearerOf(authHdr)));
  const wasOurs = SESSION.state === 'ours';
  watchSetCookie(cookieHdr, setCookies, url);
  // the walk signed our own account out (its own sign-out action, the answer to a sign-out on our session): the next
  // action signs in again, not counted as a session change; a switch in the same answer wins
  if (wasOurs && SESSION.state !== 'switched' && carriedOurs && SESSION.walkSignOut && signOutCall(method, pathWords(url))) {
    [SESSION.state, SESSION.why] = ['signedout', 'the walk signed out'];
    return;
  }
  if (text && compareWho(whoIn(url, text)) === 'other') switched('the product names another signed-in account');
}
// Sign-up (JC_SIGNUP=1, act mode): the run signs up its own test accounts, <role>-<n>-<run>@test.revealwhy.com, with
// a random password kept in memory only. Caps per RUN (all its drivers share JC_RUN_DIR): JC_MAX_ACCOUNTS (4, at most
// 20) a run, and 20 a product (its act origins) a day in a local state file; each count is changed under a lock.
// lane 9: in act mode the run may sign up its own test accounts without the owner setting a switch (JC_SIGNUP=0 turns it
// off; the hosted runner keeps its own setting). The accounts are <role>-<n>-<run>@test.revealwhy.com: nobody's mailbox.
const SIGNUP = MODE === 'act' && (env.JC_SIGNUP === '1' || (env.JC_SIGNUP !== '0' && env.JC_PRIVATE_WALK !== '1'));
// a signed-in phrase on the screen after the sign-up (a positive sign, when the sign-up page did not show it)
const SIGNED_IN_PHRASE = /(^|[^a-z])(sign(ed)? ?out|log(ged)? ?out|good to see you|welcome back|signed in as|logged in as|my account)([^a-z]|$)/i;
const maxAsked = Math.floor(Number(env.JC_MAX_ACCOUNTS ?? 4));
const MAX_ACCOUNTS = Number.isFinite(maxAsked) && maxAsked >= 0 ? Math.min(maxAsked, 20) : 4;
const MAX_ACCOUNTS_DAY = 20;
// one folder per run, set by the skill (with the run's id in its path): every driver of that run shares it
const RUN_DIR = env.JC_RUN_DIR ? path.resolve(env.JC_RUN_DIR) : SIGNUP && env.JC_SIGNUP !== '1' ? path.join(OUT, 'run') : null; // lane 9: a default folder, so sign-up needs no setting
const RUN_FILE = RUN_DIR ? path.join(RUN_DIR, 'run-accounts.json') : null;
const RUN_ACCOUNTS = []; // this driver's sign-ups: { role, n, address, status } (never the password)
const ROLE_COUNT = new Map();
const SIGNUP_STATE = path.join(env.JC_STATE_DIR ?? path.join(env.HOME ?? '~', '.job-check'), 'signups.json');
const roleSlug = (r) => String(r ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'user';
const roleTitle = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1);
const newRunCode = () => Array.from(crypto.randomBytes(12), (b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join('');
/** A small JSON file changed under a lock (an atomically created lock file; a lock older than 30 s is stale). */
function withLock(file, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const until = Date.now() + 5000;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // a stale lock (older than 30 s) is taken over by renaming it to a name of our own, then checked: if what we
      // renamed was fresh (another driver took it meanwhile), it is put back
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 30000) {
          const mine = `${lock}.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
          fs.renameSync(lock, mine);
          if (Date.now() - fs.statSync(mine).mtimeMs > 30000) fs.unlinkSync(mine);
          else {
            try {
              fs.linkSync(mine, lock);
            } catch {
              /* a newer lock is there: it stands */
            }
            fs.unlinkSync(mine);
          }
        }
      } catch {
        /* gone meanwhile, or another driver took it over */
      }
      if (Date.now() > until) throw new Error(`${path.basename(file)} is locked`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const j = raw === null ? null : JSON.parse(raw); // a file that does not parse refuses (never read as empty)
    const out = fn(j);
    if (out?.write) fs.writeFileSync(file, JSON.stringify(out.write), { mode: 0o600 });
    return out?.result;
  } finally {
    try {
      fs.unlinkSync(lock);
    } catch {
      /* gone */
    }
  }
}
/** The run's code and its sign-up count (shared by all the run's drivers). change: +1 reserves (null at the cap), -1 gives back. */
function runAccounts(change = 0) {
  return withLock(RUN_FILE, (j) => {
    const cur = j === null ? { run: newRunCode(), count: 0 } : j;
    if (!/^[a-z2-7]{12}$/.test(String(cur.run)) || !Number.isInteger(cur.count)) throw new Error('run-accounts.json is not ours');
    if (change > 0 && cur.count >= MAX_ACCOUNTS) return { result: null };
    const next = { ...cur, run: cur.run, count: Math.max(0, cur.count + change) };
    return { write: next, result: next };
  });
}
/** The role number for a new sign-up, handed out under the run's lock (every driver of the run shares one counter per
 * role: next = the highest issued + 1). Only a number whose sign-up sent nothing is given back, and only while it is
 * still the highest (releaseRoleNumber), so two drivers never share an address. */
const COLLIDED = new Set(); // our run's addresses another driver had already signed up (logged once)
function nextRoleNumber(role) {
  const mine = Math.max(0, ...RUN_ACCOUNTS.filter((a) => a.role === role).map((a) => a.n), ROLE_COUNT.get(role) ?? 0);
  if (!RUN_FILE) {
    ROLE_COUNT.set(role, mine + 1);
    return mine + 1;
  }
  return withLock(RUN_FILE, (j) => {
    const cur = j === null ? { run: newRunCode(), count: 0 } : j;
    if (!/^[a-z2-7]{12}$/.test(String(cur.run)) || !Number.isInteger(cur.count)) throw new Error('run-accounts.json is not ours');
    const roles = cur.roles && typeof cur.roles === 'object' && !Array.isArray(cur.roles) ? { ...cur.roles } : {};
    const n = Math.max(Number.isInteger(roles[role]) ? roles[role] : 0, mine) + 1;
    roles[role] = n;
    ROLE_COUNT.set(role, n);
    return { write: { ...cur, roles }, result: n };
  });
}
function releaseRoleNumber(role, n) {
  if (!RUN_FILE) {
    if (ROLE_COUNT.get(role) === n) ROLE_COUNT.set(role, n - 1);
    return;
  }
  try {
    withLock(RUN_FILE, (j) => {
      if (!j || !j.roles || j.roles[role] !== n) return {};
      ROLE_COUNT.set(role, n - 1);
      return { write: { ...j, roles: { ...j.roles, [role]: n - 1 } } };
    });
  } catch {
    /* kept: a gap in the numbers, never a shared address */
  }
}
/** Today's sign-ups for this product (its act origins). change: +1 reserves (null at the cap), -1 gives back. */
function dayAccounts(change = 0) {
  const day = new Date().toISOString().slice(0, 10);
  return withLock(SIGNUP_STATE, (j) => {
    const all = j === null ? {} : j;
    if (typeof all !== 'object' || Array.isArray(all)) throw new Error('signups.json is not ours');
    const n0 = Number(all[OWN_KEY]?.[day] ?? 0);
    if (!Number.isInteger(n0)) throw new Error('signups.json is not ours');
    if (change > 0 && n0 >= MAX_ACCOUNTS_DAY) return { result: null };
    all[OWN_KEY] = { [day]: Math.max(0, n0 + change) }; // only today's count is kept
    return { write: all, result: all[OWN_KEY][day] };
  });
}
let RUN_CODE = null;
if (MODE === 'act' && !IMPORTED && RUN_FILE) {
  try {
    RUN_CODE = runAccounts(0).run;
  } catch {
    RUN_CODE = null; // signup refuses: the run file could not be read
  }
}
/** A write that sets a record public, published or live (by its value, not its key's name). */
const publicFlagOf = (fields) => fields.some(([k0, v]) => { const k = lk(k0); return (/^(status|state|publish_?status|publication_?status)$/i.test(k) && /^(published|public|live)$/i.test(v.trim())) || (/^(published_?at|publish_?at|publishedat|publishat|go_?live_?at)$/i.test(k) && !/^(null|false|0|)$/i.test(v.trim())) || (/^(visibility|privacy|sharing|share_?mode|access(_?level)?|link_?sharing|audience)$/i.test(k) && /^(public|anyone|everyone|open|world|unlisted|link|anyone_?with_?link)$/i.test(v.trim())) || (/^(is_?public|public|public_?access|is_?published|published|is_?shared|shared|listed|discoverable)$/i.test(k) && /^(true|1|yes)$/i.test(v.trim())) || (/^(public_?access)$/i.test(k) && !/^(false|none|private|0|)$/i.test(v.trim())); });
/**
 * The account scope (the account model, step 4). In our own signed-up account ('own') or a customer account declared
 * isolated ('isolated'), while the session is ours, any record may be created, edited or deleted; what stays refused is
 * payments and billing changes, sends to anyone who is not a visible test address, publishing, secrets that could leave
 * the browser, acting as another account, unreadable bodies, the run's create cap, and on a customer account its own
 * sign-in. Workspaces are not checked (the report says so). Anything else falls back to the frozen per-record firewall.
 */
let SCOPE_OVERRIDE = null; // for reviewers' probes only (setScopeForProbe)
const ISOLATED_BY_DEFAULT = env.JC_ISOLATED === '1' || (env.JC_ISOLATED !== '0' && env.JC_PRIVATE_WALK !== '1');
function scopeKind() {
  if (SCOPE_OVERRIDE) return SESSION.inSignIn || SU ? null : SCOPE_OVERRIDE;
  if (MODE !== 'act' || !SESSION.active || SESSION.state !== 'ours' || SESSION.inSignIn || SU) return null;
  const me = norm(ACTIVE.username ?? '');
  if (me && RUN_ACCOUNTS.some((a) => norm(a.address) === me && a.status === 'signed up') && CREDS.has(ACTIVE.username)) return 'own';
  // lane 9 (owner's rule, 21 December): on an origin the owner named for acting, with the test account the owner gave,
  // the account scope is the default. Create, edit and send to test addresses go and are logged; money, a recipient who
  // is not a tester, a delete of a record this run did not make and the account's secrets stay refused (scopeJudge).
  // JC_ISOLATED=0 brings the per-record firewall back. The hosted runner (JC_PRIVATE_WALK) keeps its own setting.
  if (ISOLATED_BY_DEFAULT && ACCOUNT.USERNAME && me === norm(ACCOUNT.USERNAME)) return 'isolated';
  // shared_account: a given account that is not isolated gets the scope; never the customer's own data (see scopeJudge)
  if (SWITCHES.shared_account && ACCOUNT.USERNAME && me === norm(ACCOUNT.USERNAME)) return 'shared';
  return null;
}
/** Words of any text, split on every non-letter-or-digit and on camelCase: "mutation{publishPost(id:7)}" → "mutation publish Post id 7". */
const flatWords = (x) => String(x ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim();
/**
 * D11 refined (owner, 7 Dec): a key that holds a money amount. amount, price, cost, fee, sum or charge as its first or last
 * word, a *_cents key, or total/subtotal on its own, before an amount word (total_amount, totalPrice) or as the last word
 * (order_total). Not a count that merely starts with "total" (total_rooms, total_floors): a bare currency SETTING next
 * to counts is not an amount sent with a currency.
 */
const moneyAmountKey = (k) => {
  const w = flatWords(k).toLowerCase().split(' ').filter(Boolean);
  if (!w.length) return false;
  const M = /^(amount|amounts|price|prices|cost|costs|fee|fees|sum|charge|charges)$/;
  const T = /^(total|totals|subtotal|subtotals|grandtotal)$/;
  const U = /^(amount|price|cost|value|due|net|gross|cents|paid|fee|fees|incl|excl|tax)$/;
  const first = w[0];
  const last = w[w.length - 1];
  return M.test(first) || M.test(last) || last === 'cents' || T.test(last) || (T.test(first) && (w.length === 1 || U.test(w[1])));
};
/** The keys and values of a GraphQL text's inline arguments (status: PUBLISHED, plan:"pro", userIds:[42,43]), with
 * each $variable read from the request's own variables (every leaf under it). */
function gqlArgs(t, variables = null) {
  const out = [];
  const leaves = (v) => (v === null || v === undefined ? [] : Array.isArray(v) ? v.flatMap(leaves) : typeof v === 'object' ? Object.values(v).flatMap(leaves) : [String(v)]);
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*("(?:[^"\\]|\\.)*"|\[[^\[\]]*\]|\$[A-Za-z_][A-Za-z0-9_]*|[A-Za-z0-9_.+-]+)/g;
  let m;
  while ((m = re.exec(String(t ?? '')))) {
    const [, k, v] = m;
    if (v.startsWith('[')) for (const x of v.slice(1, -1).split(',').map((y) => y.trim()).filter(Boolean)) out.push([k, x.replace(/^"|"$/g, '')]);
    else if (v.startsWith('$')) for (const x of leaves(variables?.[v.slice(1)])) out.push([k, x]);
    else out.push([k, v.replace(/^"|"$/g, '')]);
  }
  return out;
}
const PUBLISH_WORDS = /(^| )(publish|publishes|published|publishing|make public|share publicly|go live|golive|visible to everyone)( |$)/i;
const BROADCAST_WORDS = /(^| )(broadcast\w*|announce\w*|announcements?|post to all|everyone|all members|all users|notify all|send to all|campaigns? send|send campaigns?|newsletters? send|send newsletters?|blast)( |$)/i;
const broadcastSaid = (t) => BROADCAST_WORDS.test(t) || BROADCAST_EXTRA.some((w) => new RegExp(`(^| )${w.replace(/ /g, ' ?')}( |$)`, 'i').test(t));
/** The switch uses of this run (real sends, publishes, broadcasts), under the run's lock: n > 0 reserves (null past the cap). */
let switchUsesHere = { real_sends: 0, publish: 0, broadcast: 0 };
const SWITCH_CAP = { real_sends: () => MAX_REAL_SENDS, publish: () => MAX_PUBLISH, broadcast: () => MAX_BROADCAST };
function switchCount(kind, n = 0) {
  const max = SWITCH_CAP[kind]();
  if (!RUN_DIR) {
    const cur = switchUsesHere[kind] ?? 0;
    if (n > 0 && cur + n > max) return null;
    switchUsesHere[kind] = Math.max(0, cur + n);
    return switchUsesHere[kind];
  }
  return withLock(path.join(RUN_DIR, 'run-switches.json'), (j) => {
    const cur = j === null ? {} : j;
    const n0 = Number(cur[kind] ?? 0);
    if (!Number.isInteger(n0)) throw new Error('run-switches.json is not ours');
    if (!n) return { result: n0 };
    if (n > 0 && n0 + n > max) return { result: null };
    return { write: { ...cur, [kind]: Math.max(0, n0 + n) }, result: n0 + n };
  });
}
/** A use of a switch, logged with the run, who turned it on, and the recipients masked. */
function logSwitchUse(use, method, url) {
  if (IMPORTED) return;
  try {
    note(switchesLog, { switch: use.switch, by: ALLOW_BY || null, run: runId(), method, path: mask(new URL(url).pathname), account: accountRef(), ...(use.to?.length ? { to: use.to.map(maskPerson) } : {}) });
  } catch {
    /* the writes log still has it */
  }
}
/** The switch uses a request makes in the account scope (what the guard let go): real sends, publishes, broadcasts. */
function switchUsesOf(url, method, body, ctype, headers, scope) {
  try {
    const u = new URL(url);
    const rb = readBody(String(body ?? ''), String(ctype ?? ''));
    const opName = rb.fields.filter(([k]) => /^operation_?name$/i.test(lk(k))).map(([, v]) => words(v)).join(' ');
    const gqlText = rb.fields.filter(([k]) => /^query$/i.test(k.split('.').pop() ?? k)).map(([, v]) => v).join(' ');
    const out = {};
    const why = scopeJudge({ u, method, fields: rb.fields, text: String(body ?? ''), opName, gqlText, headers, scope, bodyProblem: rb.problem, ctype }, out);
    return why ? null : out.uses ?? [];
  } catch {
    return null;
  }
}
/** The ids of the records this run made (and can prove: a 201 create with an id or a Location). */
function runOwnedIds() {
  const own = readOwn();
  const recs = (Array.isArray(own._scope?.[OWN_KEY]) ? own._scope[OWN_KEY] : []).filter((r) => r.run === runId() && !r.cleanup);
  const ids = new Set();
  for (const r of recs) {
    const t = cleanupTarget(r);
    if (t.target) ids.add(new URL(t.target).pathname.split('/').pop());
  }
  return ids;
}
/** A write that touches only records this run made: a POST to a collection (a new record) names no record; any other
 * write names records by its address's id-like steps and its id keys, all of which must be this run's. */
/** J1: a POST whose last step is preview-token, preview_token, preview-link, preview_url or preview, naming a record by
 * its id in the address, every id one this run made. */
/** G6 (the coordinator's ruling of 9 Dec): a preview or share token of a record in the run's own scope is not a credential.
 * The record is one this run made, or any record of our own or an isolated test account (every record there is the
 * account's own). Never under keys, tokens, integrations, OAuth, sign-in, sessions, users or accounts: those stay
 * refused as secrets. The token is masked in every log. */
const PREVIEW_STEP = /^(preview[-_]?token|preview[-_]?link|preview[-_]?url|preview|share[-_]?token|share[-_]?link|share[-_]?url)$/i;
const NOT_A_PREVIEW_PARENT = /^(api[-_]?keys?|apikeys?|keys?|tokens?|credentials?|secrets?|integrations?|webhooks?|hooks?|oauth\w*|service[-_]?accounts?|auth\w*|sessions?|logins?|sign[-_]?ins?|users?|members?|accounts?)$/i;
function previewOfOwn(u, method, fields) {
  if (String(method).toUpperCase() !== 'POST') return false;
  const segs = u.pathname.split('/').filter(Boolean).map(cleanSeg);
  if (!PREVIEW_STEP.test(segs[segs.length - 1] ?? '')) return false;
  if (segs.slice(0, -1).some((x) => NOT_A_PREVIEW_PARENT.test(x))) return false;
  const idLike = (x) => ID_SEGMENT.test(x) || /^\d+$/.test(x) || /^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/.test(x);
  if (!segs.slice(0, -1).some(idLike)) return false;
  const sc = scopeKind();
  return sc === 'own' || sc === 'isolated' || onlyOwnRecords(u, method, fields);
}
function onlyOwnRecords(u, method, fields) {
  const ids = runOwnedIds();
  const idLike = (x) => ID_SEGMENT.test(x) || /^\d+$/.test(x) || /^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*$/.test(x);
  if (matrixIds(u.pathname).some((x) => !ids.has(x))) return false;
  const segs = u.pathname.split('/').filter(Boolean).map(cleanSeg);
  const pathIds = segs.filter(idLike);
  const bodyIds = fields.filter(([k, v]) => /(^|_)(id|ids|uuid)$|[a-z]Ids?$/.test(lk(normKey(k))) && idLike(String(v).trim())).map(([, v]) => String(v).trim());
  if (!pathIds.length && !bodyIds.length) return String(method).toUpperCase() === 'POST';
  // G29: a DELETE removes the record its last step names; the ids before it are containers (DELETE
  // /portfolios/1/members/invites/<ours> removes our invitation, not portfolio 1). Only when that last step is ours.
  if (String(method).toUpperCase() === 'DELETE' && segs.length && idLike(segs[segs.length - 1]) && ids.has(segs[segs.length - 1])) return bodyIds.every((x) => ids.has(x));
  return [...pathIds, ...bodyIds].every((x) => ids.has(x));
}
const SECRET_WORDS = /(^| )(api ?keys?|apikeys?|keys|tokens?|access ?tokens?|personal ?access ?tokens?|pats?|credentials?|secrets?|integrations?|webhooks?|hooks?|oauth ?apps?|oauth ?clients?|service ?accounts?|connections?|installs?|installations?|signing)( |$)/i; // lane 9: 'applications' went (a job or hotel application is a record; an OAuth app is still 'oauth apps')
const SECRET_KEY = /^(api_?keys?|apikey|keys|tokens?|access_?tokens?|refresh_?tokens?|secrets?|client_?secret|credentials?|private_?key|webhooks?|webhook_?url|hooks?|hook_?url|integrations?|pats?|service_?accounts?|signing_?\w*)$|(secret|token)$/i;
const AS_OTHER = /(^| )(impersonat\w*|switch ?account|switch ?user|masquerade|become|sudo|login ?as|log ?in ?as|sign ?in ?as|act ?as|run ?as|assume\w*|on ?behalf\w*|as ?user)( |$)/i;
const SIGN_OUT_WORDS = /(^| )(log ?out|sign ?out|logoff|log off)( |$)/i;
/** A sign-out: a sign-out address, or a DELETE or POST to session(s) (a single-page app's sign-out). */
// a sign-out: its words anywhere; a DELETE of a session; a POST to logout or signout, or to a session address that is
// only the account's own (/session, /api/session, /auth/session, /users/me/sessions). A study's or a chat's session
// (/s/api/neuro/session, J10 of 12 Dec) is a record of the product, not the account's sign-in
const signOutCall = (method, pathW) =>
  SIGN_OUT_WORDS.test(pathW) ||
  (/^DELETE$/i.test(method ?? '') && /(^| )(session|sessions|logout|signout)( |$)/i.test(pathW)) ||
  (/^POST$/i.test(method ?? '') && (/(^| )(logout|signout)( |$)/i.test(pathW) || /^((api|v\d+|auth|account|accounts|users?|user|me|self|current|identity|sso|oauth|web) )*(session|sessions)$/i.test(String(pathW).trim())));
const luhn = (v) => {
  const d = String(v ?? '').replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = Number(d[d.length - 1 - i]);
    if (i % 2) x = x * 2 > 9 ? x * 2 - 9 : x * 2;
    sum += x;
  }
  return sum % 10 === 0;
};
// creates per run in scope: JC_MAX_CREATES (20), 5 on a product where the walk cannot delete what it made (JC_NO_DELETE=1);
// a place is reserved under the lock when the guard lets a create go, and given back when it is refused or answered 400+
// (c, 8 Dec) the default and the most a run may ask for are 100; socket and metrics noise never counts
const maxCreatesAsked = Math.floor(Number(env.JC_MAX_CREATES ?? 100));
const MAX_CREATES = env.JC_NO_DELETE === '1' ? 5 : Number.isFinite(maxCreatesAsked) && maxCreatesAsked >= 0 ? Math.min(maxCreatesAsked, 100) : 100;
let createsHere = 0;
/** Reserve (n > 0: null when it would pass the cap) or give back (n < 0) creates; n = 0 reads the count. */
function scopeCreates(n = 0) {
  const step = (n0) => (n > 0 && n0 + n > MAX_CREATES ? null : Math.max(0, n0 + n));
  if (!RUN_DIR) {
    const next = step(createsHere);
    if (next !== null) createsHere = next;
    return n > 0 ? (next === null ? null : next) : createsHere;
  }
  return withLock(path.join(RUN_DIR, 'run-creates.json'), (j) => {
    const n0 = j === null ? 0 : Number(j.creates);
    if (!Number.isInteger(n0)) throw new Error('run-creates.json is not ours');
    if (!n) return { result: n0 };
    const next = step(n0);
    return next === null ? { result: null } : { write: { creates: next }, result: next };
  });
}
const CAP_WHY = () => `the run's create cap (${MAX_CREATES}${env.JC_NO_DELETE === '1' ? ': the walk cannot delete what it makes here' : ', JC_MAX_CREATES'}) is used up`;
/** A place for one request: reserved when it is sent, given back once (a refusal after the guard, a failed send, a
 * refused redirect, an answer of 400 or more, a PUT not answered 201). */
function reservation(n) {
  if (!n) return { ok: true, n: 0, release() {}, keep() {} };
  let got;
  try {
    got = scopeCreates(n);
  } catch {
    got = null;
  }
  if (got === null) return { ok: false, n, release() {}, keep() {} };
  let open = true;
  return {
    ok: true,
    n,
    release() {
      if (!open) return;
      open = false;
      try {
        scopeCreates(-n);
      } catch {
        /* the count file is gone or not ours: the cap refuses the next create */
      }
    },
    keep() {
      open = false;
    },
  };
}
const RECIPIENT_KEY = /^(to|cc|bcc|recipients?\w*|receivers?\w*|send_?to|share_?with|shared_?with|invitees?|invites?|invite_?\w+|members?|member_?ids?|memberIds?|user_?ids?|userIds?|users|assignees?|assignee_?\w+|assigneeIds?|assigned_?to|participants?|participant_?ids?|collaborators?|contacts?|contact_?ids?|people|person_?ids?|segments?|audiences?|lists?|list_?ids?|groups?|group_?ids?|channels?|emails?)$/i;
/** The request names recipient keys and every one is empty (an empty string, list or object, null or whitespace): it is
 * not a send, and is judged as a normal write (a non-empty value that is not a visible test address stays refused). */
const blankValue = (v) => /^\s*(null|\[\s*\]|\{\s*\})?\s*$/i.test(String(v ?? ''));
function recipientsAllBlank(fields, text) {
  const rf = fields.filter(([k]) => normKey(k).split('.').some((p) => RECIPIENT_KEY.test(p)));
  // a JSON key holding an empty list or object leaves no field: read it from the text
  const emptyJson = [...String(text ?? '').matchAll(/"([^"\\]{1,80})"\s*:\s*(\[\s*\]|\{\s*\})/g)].map((m) => m[1]).filter((k) => RECIPIENT_KEY.test(k));
  if (!rf.length && !emptyJson.length) return false;
  return rf.every(([, v]) => blankValue(v));
}
function scopeJudge({ u, method, fields: fields0, text, opName, gqlText, headers, scope, bodyProblem, ctype }, out = null) {
  const uses = [];
  if (out) out.uses = uses;
  // a body we cannot read is never sent: XML, JSON sent as a form, gRPC-web, a JSON object with a key twice
  const t0 = String(text ?? '').trim();
  // lane 9: a plain file upload (octet-stream) is an ordinary step of a job; in our own or an isolated test account it
  // goes and is logged. XML and gRPC bodies can carry recipients and commands we cannot read: still refused.
  const upload = /octet-stream/i.test(String(ctype ?? '')) && (scope === 'own' || scope === 'isolated') && !/^</.test(t0);
  if (bodyProblem && !upload) return `${bodyProblem}: never sent in act mode`;
  if (!upload && (/^</.test(t0) || /grpc|protobuf|xml|octet-stream/i.test(String(ctype ?? '')))) return 'a body we cannot read (XML, gRPC or binary): never sent in act mode';
  if (/^[[{]/.test(t0) && !/json/i.test(String(ctype ?? ''))) return 'a JSON body sent as another type: never sent in act mode';
  if (/^[[{]/.test(t0) && jsonDupKeys(t0)) return 'a JSON body with a key twice: never sent in act mode';
  const key = (k) => lk(normKey(k));
  // a GraphQL request's own variables, for its $variables
  let variables = null;
  try {
    const j = JSON.parse(String(text ?? ''));
    variables = typeof j?.variables === 'string' ? JSON.parse(j.variables) : j?.variables ?? null;
  } catch {
    variables = null;
  }
  const fields = [...fields0, ...gqlArgs(gqlText, variables)];
  const values = fields.map(([, v]) => String(v ?? ''));
  const commands = fields.filter(([k]) => /^(action|method|op|operation|command|cmd|verb|intent|type|event|do|task|mutation|rpc|fn|call|_?method)$/i.test(key(k))).map(([, v]) => flatWords(v)).join(' ');
  const shortValues = values.map((v) => v.trim()).filter((v) => v && v.length <= 64 && !/\s/.test(v)).map(flatWords).join(' ');
  const keyWords = fields.map(([k]) => flatWords(key(k))).join(' ');
  const said = `${flatWords(u.pathname)} ${flatWords(opName)} ${flatWords(gqlText)} ${commands}`;
  // transport: an upsert by header, a method override in the address
  if (/resolution\s*=/i.test(String(headers?.prefer ?? ''))) return 'an upsert (it can overwrite an existing record): never in act mode';
  // lane 9: only a key that overrides the method (_method, method, x-http-method-override); sort_method, payment_method
  // and the like are data
  if ([...u.searchParams.keys()].some((k) => /^(_?method|_?http_?method|(x[-_])?http[-_]method[-_]override|method[-_]?override|override)$/i.test(k))) return 'a method override in the address: never in act mode';
  // acting as another account: by words, by a header or a query key, or a sign-in under a user's id
  const asHeader = Object.keys(headers ?? {}).some((h) => /^x-[a-z0-9-]*-as(-|$)|on-behalf|impersonat|sudo/i.test(h));
  const asQuery = [...u.searchParams.keys()].some((k) => /(^|_)(as_?user|act_?as|run_?as|on_?behalf\w*|impersonat\w*|sudo|switch_?user)$/i.test(k));
  const asPath = /\/users?\/[^/]+\/(sign_?in|login|session|sessions|impersonate)\b/i.test(u.pathname);
  if (AS_OTHER.test(said) || AS_OTHER.test(keyWords) || asHeader || asQuery || asPath) return 'acting as another account: never';
  // the short block list (the owner's decision of 7 Dec): in the account scope every write goes and is logged, but for
  // 1 moving money, 2 messages to real people, 3 plan or sales requests (judged before the scope), 4 credentials and
  // the account's identity, 5 records this run did not make; words inside values are never a reason on their own
  const PAY = 'a payment, order, plan or billing change: never';
  const payClause = (c) => {
    if (out) out.clause = c;
    return PAY;
  };
  // G14: the key path that matched, for the stops log (never its value; list positions as [])
  const hit = (k) => {
    if (out) out.keyPath = normKey(k).split('.').map((p) => (/^\d+$/.test(p) ? '[]' : p)).join('.');
  };
  // 1. moving money: a path step or a GraphQL operation or mutation field for payment, checkout, order (a purchase),
  // billing, subscription, invoice, charge, refund or cart; a processor id; card data (a Luhn number in a short value).
  // A price, an amount or a currency stored on a record is data.
  const camelWords = (x) => String(x).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const PAY_STEP = /^(pay|payments?|payouts?|checkouts?|orders?|purchases?|billing|subscriptions?|invoices?|charges?|refunds?|carts?|top[-_]?ups?|add[-_]?ons?|redeem|redemptions?)$/i;
  const paySteps = u.pathname.split('/').filter(Boolean).map(cleanSeg).some((st) => PAY_STEP.test(st) || PAY_STEP.test(st.replace(/[-_]/g, '')) || (/[a-z][A-Z]/.test(st) && camelWords(st).some((w) => PAY_STEP.test(w))));
  const opRaw = fields0.filter(([k]) => /^operation_?name$/i.test(lk(k))).map(([, v]) => String(v));
  const gqlRoots = /\b(mutation|subscription)\b/.test(String(gqlText)) ? [...String(gqlText).matchAll(/([A-Za-z_]\w*)\s*[({]/g)].map((m) => m[1]).filter((x) => !/^(mutation|subscription|query|fragment|on)$/i.test(x)) : [];
  const payOp = [...opRaw, ...gqlRoots].some((x) => PAY_STEP.test(x) || camelWords(x).some((w) => PAY_STEP.test(w)));
  const processorId = values.some((v) => /(^|[^A-Za-z0-9])(price|prod|sub|cus|pi|cs|seti|in)_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{8,}/.test(v) || /(^|[^A-Za-z0-9])(pm|tok)_[A-Za-z0-9_]{4,}/.test(v));
  if (paySteps) return payClause('pay-path');
  if (payOp) return payClause('pay-op');
  if (processorId) return payClause('processorId');
  // card data (the ruling of 12 Dec): a 13–19 digit value that passes Luhn, AND a key path naming a card or a payment-like
  // request path; an id, a timestamp or another long number in ordinary data (a survey's 40 design keys) is data
  const CARD_PART = /^(cards?|cc|pan|cardnumber|card_?number|ccnum|cc_?num(ber)?|creditcard|credit_?card)$/i;
  const cardKey = (k) => normKey(k).split('.').some((part) => CARD_PART.test(part) || stepWords(part).some((w) => /^(card|cards|cc|pan|creditcard)$/i.test(w)));
  const payLikePath = /(^|[^a-z])(checkout|payments?|billing|cards?)([^a-z]|$)/i.test(u.pathname);
  const cardHit = fields.find(([k, v]) => String(v).trim().length <= 32 && luhn(String(v)) && (cardKey(k) || payLikePath));
  if (cardHit) {
    hit(cardHit[0]);
    return payClause('luhn-field');
  }
  // the account's own plan: a plan, tier, package, licence, seat or quantity key on an account-level container (a
  // workspace, an organisation, a team, a tenant, an account, a subscription) buys; on a plain record it is data
  const ACCOUNT_CONTAINER = /(^| )(workspaces?|orgs?|organi[sz]ations?|teams?|tenants?|accounts?|subscriptions?)( |$)/i;
  const planKey = (k) => /^(plan|plans|plan_?\w+|tier|tiers|package|packages|editions?|sku|licen[cs]e\w*|seats?|seat_?count|quantity|qty|member_?limit|\w+_limit|\w+Limit)$/i.test(k);
  if (ACCOUNT_CONTAINER.test(`${flatWords(u.pathname)} ${flatWords(opName)} ${gqlRoots.map(flatWords).join(' ')}`) && fields.some(([k]) => planKey(key(k)))) {
    hit(fields.find(([k]) => planKey(key(k)))[0]);
    return payClause('account-plan');
  }
  // secrets that could leave the browser
  // the ruling of 12 Dec (J10): a token, auth or key value sent back to the product's own origins is normal use
  // (surveyToken, previewAuth); a secret-shaped key counts when the write goes to a host outside them, or when its key
  // creates or changes a credential (a password, an API key, a client secret); paths naming keys, tokens, integrations,
  // webhooks or OAuth stay refused below
  // (a password key is the identity rule's, below, with its own words)
  const CRED_KEY = /^(api_?keys?|apikey|client_?secret|private_?key|secret_?key|access_?keys?|signing_?\w*|webhook_?secret|secrets?|credentials?)$/i;
  const secretKeyOf = (k) => !/^(_?csrf\w*|xsrf\w*|authenticity_?token|_token|csrfmiddlewaretoken)$/i.test(key(k)) && (CRED_KEY.test(key(k)) || (SECRET_KEY.test(key(k)) && !ACT.has(u.origin)));
  const secretKeyed = fields.some(([k]) => secretKeyOf(k));
  // J1: the product's own preview of a record this run made (POST …/<own id>/preview-token) goes, with no secret-like key
  if (!secretKeyed && previewOfOwn(u, method, fields)) {
    /* not a secret of the account: the preview link of the run's own record */
  } else if (SECRET_WORDS.test(said) || secretKeyed) {
    const sk = fields.find(([k]) => secretKeyOf(k));
    if (sk) hit(sk[0]);
    return 'an API key, token, credential or integration: never (the secret could leave the browser)';
  }
  // a send outside the product: a webhook, a callback, a chat channel, an address on another host (with or without a scheme)
  // M1: an outside send is judged by the request's host and by destination keys only (webhook, callback, url, endpoint,
  // target, redirect, hook and their _url/Url forms, a redirect-after key); a URL in any other field (a message, content,
  // text, answer, a link the product stores) is data, not a destination. M2: a destination key with a foreign URL is refused.
  const DEST_KEY = /^((webhooks?|callbacks?|endpoints?|targets?|redirects?|hooks?|notify|notifications?|pings?)(_?(url|uri)s?)?|urls?|uris?|redirect_?(to|url|uri)|next|return|return_?to|returnTo|continue|goto|go_?to|success_?url|cancel_?url|back|back_?url|backUrl)$/i;
  // M1b: a url-type key (url, uri, link, href, src) under a content container, at any depth, on a request to an act
  // origin, is data; at the top level, or under a destination parent, it is a destination
  const CONTENT_PART = /^(sources?|citations?|references?|links|results?|items?|messages?|contents?|blocks?|attachments?|cards?|suggestions?|text|body|answers?|html|markdown|md|reply|replies|response|output|summary|parts?|turns?)$/i;
  const DEST_PARENT = /(webhook|callback|hook|notify|integration|channel|redirect)/i;
  const URL_TYPE = /^(urls?|uris?|links?|hrefs?|src)$/i;
  // M3: the product's own import of a page from its address (POST …/new-from-url {url}): a plain http(s) URL in a
  // url-type key, to an act origin, on an import path, never under a webhook, callback, hook, notify, redirect, return or
  // endpoint key, with no user:pass and no token, key, sig or secret in its query
  const IMPORT_STEP = /^(import\w*|from[-_]?url|fetch|scrape|crawl|preview[-_]?url|unfurl)$/i;
  const importPath = ACT.has(u.origin) && (u.pathname.split('/').filter(Boolean).some((x) => IMPORT_STEP.test(cleanSeg(x))) || /(^| )(import|from url|scrape|crawl|unfurl)( |$)/i.test(flatWords(u.pathname)));
  const plainUrl = (s0) => {
    try {
      const h = new URL(s0);
      return /^https?:$/.test(h.protocol) && !h.username && !h.password && ![...h.searchParams.keys()].some((q) => /token|key|sig|secret|signature|auth|password|code/i.test(q));
    } catch {
      return false;
    }
  };
  const otherHost = (k, v) => {
    const parts = normKey(k).split('.');
    const anc = parts.slice(0, -1);
    const destParent = anc.some((p) => DEST_PARENT.test(p));
    const urlType = URL_TYPE.test(key(k));
    if (!(DEST_KEY.test(key(k)) || urlType)) return false;
    // G13 (ruling of 9 Dec): on a write to an act origin, a URL in a url-type key (url, uri, link, href, src, at any depth)
    // is data the product stores (a cited source, a finding's link), not an address it will call; only a destination key
    // (webhook, callback, redirect_uri, notify_url, endpoint and the like) or a key under one is a destination
    if ((urlType || /^(urls?|uris?)$/i.test(key(k))) && !destParent && ACT.has(u.origin) && !importPath) return false;
    const s1 = String(v).trim();
    if (urlType && importPath && ![...parts].some((p) => /(webhook|callback|hook|notify|redirect|return|endpoint)/i.test(p)) && plainUrl(s1)) {
      try {
        const host = new URL(s1).hostname;
        if (!IMPORT_HOSTS.has(host)) {
          IMPORT_HOSTS.add(host);
          note(writesLog, { import: true, url: mask(u.pathname), host: host.replace(/^(.)[^.]*(.*)$/, (m, a, b) => `${a}…${b}`) });
        }
      } catch {
        /* logged once at most */
      }
      return false;
    }
    const s0 = String(v).trim();
    // a URL carrying a user or a password (https://u:p@host/): never, wherever it sits
    try {
      const hc = new URL(s0);
      if (/^https?:$/.test(hc.protocol) && (hc.username || hc.password)) return true;
    } catch {
      /* not a URL */
    }
    const urlish = /^https?:\/\//i.test(s0) || /^\/\/[a-z0-9]/i.test(s0) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(s0);
    if (!urlish || /\s/.test(s0) || /^[^@\s]+@/.test(s0)) return false;
    try {
      const h = new URL(/^https?:/i.test(s0) ? s0 : `https://${s0.replace(/^\/\//, '')}`);
      if (h.origin === u.origin || ACT.has(h.origin) || [...ACT].some((o) => new URL(o).hostname === h.hostname)) return false;
    } catch {
      return false;
    }
    return !/^(website|homepage|image|avatar|logo|photo|picture|icon)$/i.test(stepWords(key(k)).pop() ?? '');
  };
  const outHit = fields.find(([k, v]) => /^(webhooks?|callbacks?)/i.test(key(k)) || /^(slack|discord|mattermost|telegram)/i.test(key(k)) || otherHost(k, v));
  if (outHit) {
    hit(outHit[0]);
    return 'a send outside the product (a webhook, a callback, a chat channel or another host): never in act mode';
  }
  // rule 3: real people. Every address, number, link and mention must be a test address or our own; a send, invite,
  // share, member or assign request goes only when every one of its recipients is such a visible address
  let decoded = text;
  try {
    decoded = /^\s*[[{]/.test(text) ? text : decodeURIComponent(String(text).replace(/\+/g, ' '));
  } catch {
    decoded = text;
  }
  const ours = (a) => TEST.has(norm(a)) || (ACTIVE.username && norm(a) === norm(ACTIVE.username)) || (ACCOUNT.USERNAME && norm(a) === norm(ACCOUNT.USERNAME));
  const dateLike = (v) => /^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(v) || /^\d{1,2}:\d{2}/.test(v);
  const PHONE_KEY = /(phone|mobile|cell|sms|whatsapp|msisdn|contact|tel(?!e))/i;
  // the ruling of 12 Dec: an address is a recipient only under a recipient key (to, cc, bcc, recipients, invitees, emails[],
  // or email on an invite, share, send or notify request); an address, a phone or a mention inside free text (text, body,
  // answer, message, content, notes, description, sources: a chat answer quoting a hotel's e-mail) is data
  // (G25, 12 Dec: suggestions, CSS and styles are content too)
  const FREE_TEXT = /^(text|texts|body|bodies|answer\w*|message|messages|content|contents|notes?|description\w*|sources?|citations?|summary|reply|replies|question\w*|prompt|comment|comments|html|markdown|md|\w*suggestions?|css|styles?|stylesheets?|svg)$/i;
  const RECIPIENT_PART = /^(to|cc|bcc|recipients?\w*|invitees?|emails|\w+_e-?mails|\w+E-?mails|(notify|notification|invite|invitation|cc|bcc|send)_?e-?mails?|send_?to|share_?with|shared_?with)$/i;
  // a live-connection (socket.io / JSON) frame: its event names say what it does, like a request's path
  // (each event of a frame is judged on its own as ["name", {…}]; a whole frame as 42["name", …])
  const wsEvents = (() => {
    const own = /^\s*\[\s*"([^"]*)"/.exec(String(text))?.[1];
    if (own) return [own];
    try {
      return socketFrames(String(text)).events.map((ev) => (/^\s*\[\s*"([^"]*)"/.exec(ev) ?? [])[1] ?? '').filter(Boolean);
    } catch {
      return [];
    }
  })();
  if (out && wsEvents.length) out.event = wsEvents.join(',').slice(0, 80);
  const sendPath = /(^| )(invit\w*|share\w*|send\w*|notif\w*)( |$)/i.test(`${flatWords(u.pathname)} ${flatWords(opName)} ${wsEvents.map(flatWords).join(' ')}`);
  const recipientKey = (k) => normKey(k).split('.').some((part) => RECIPIENT_PART.test(part)) || (sendPath && /^e-?mails?$/i.test(lk(normKey(k))));
  const freeText = (k) => normKey(k).split('.').some((part) => FREE_TEXT.test(part));
  const peopleAt = [
    ...fields.filter(([k]) => recipientKey(k)).flatMap(([k, v]) => (String(v).match(MAIL) ?? []).map((a) => [k, a])),
    ...fields.filter(([k]) => !freeText(k) && !recipientKey(k)).flatMap(([k, v]) => (String(v).match(PHONE_PLUS) ?? []).map((a) => [k, a])),
    ...fields.filter(([k, v]) => !freeText(k) && /^(tel|sms|callto|whatsapp|mailto):/i.test(String(v).trim())).map(([k, v]) => [k, String(v).trim().replace(/^(tel|sms|callto|whatsapp|mailto):/i, '')]),
    ...fields.filter(([k, v]) => !freeText(k) && PHONE_KEY.test(key(k)) && !dateLike(String(v).trim()) && String(v).replace(/\D/g, '').length >= 7).map(([k, v]) => [k, String(v)]),
  ];
  const people = peopleAt.map(([, a]) => a);
  // a mention notifies a person in a message's own text; in content (an answer, suggestions, html, css, sources) it is
  // data (G25), and a CSS at-rule (@media, @font-face …) is never a mention
  const MENTION_DATA = /^(answer\w*|\w*suggestions?|html|markdown|md|css|styles?|stylesheets?|svg|sources?|citations?|summary|description\w*|notes?)$/i;
  const CSS_AT = /^@(media|import|font-face|keyframes|-webkit-keyframes|supports|page|charset|layer|container|namespace|property|counter-style|font-feature-values)$/i;
  const mentionAt = fields.filter(([k]) => !normKey(k).split('.').some((part) => MENTION_DATA.test(part))).flatMap(([k, v]) => (String(v).match(/(^|[\s"'(])@[A-Za-z0-9_][\w.-]*/g) ?? []).map((m) => m.trim().replace(/^["'(]/, '')).filter((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.slice(1)) && !CSS_AT.test(m)).map((m) => [k, m]));
  const mentions = mentionAt.map(([, m]) => m);
  const NOT_TEST = 'a send or share to someone who is not a test address: not sent (needs the real_sends switch)';
  // ownership transfer: never, whatever the request looks like
  const OWNER_KEY = /^(owner|owners|owner_?ids?|ownerIds?|new_?owner\w*|newOwner\w*|transfer\w*)$/i;
  if (/(^| )(transfer\w*|ownership|owners?)( |$)/i.test(said) || fields.some(([k]) => normKey(k).split('.').some((p) => OWNER_KEY.test(p)))) return 'a transfer of ownership: never';
  // real_sends (a switch): a visible address of a real person may be sent to, logged and capped; JC_SEND_DOMAINS keeps it
  // to those domains (a phone then never); an id, a name or a mention is never a visible address
  const real = new Set();
  const realOk = (a) => SWITCHES.real_sends && (/@/.test(a) ? !SEND_DOMAINS.length || SEND_DOMAINS.includes(a.split('@').pop().toLowerCase()) : !SEND_DOMAINS.length);
  const NOT_REAL = (a) => (SWITCHES.real_sends && SEND_DOMAINS.length ? `a send to someone outside JC_SEND_DOMAINS (${maskPerson(a)}): not sent` : NOT_TEST);
  // a live-connection frame (the coordinator's ruling of 12 Dec, a product's assistant session): a send ONLY when a recipient key holds an
  // address that is not ours or a test address; a frame with no recipient key (a session join, its context: sessionId,
  // userId, workspaceId, the page) is never a send, whatever its event name. Ids, mentions and person words in it are data.
  const frame = wsEvents.length > 0;
  if (mentions.length && !frame) {
    hit(mentionAt[0][0]);
    return NOT_TEST;
  }
  for (const [k, a] of frame ? peopleAt.filter(([k0]) => recipientKey(k0)) : peopleAt) {
    if (ours(a)) continue;
    if (!realOk(a)) {
      hit(k);
      return NOT_REAL(a);
    }
    real.add(norm(a));
  }
  // (12 Dec) a lone "email" key is a recipient only on an invite, share, send or notify request (a profile's email is data)
  const recips = fields.filter(([k]) => normKey(k).split('.').some((p) => RECIPIENT_KEY.test(p) && !(/^e-?mail$/i.test(p) && !sendPath)));
  // S1: a send is judged from the path, the GraphQL operation, the commands outside a document, and recipient keys with
  // values; the words inside a saved document (a survey's logic actions, element types, rules, settings) never make it
  // one. S2: a recipient key inside a document that holds an address still counts (a saved address can get mail later).
  const DOC_PART = /^(surveys?|questionnaires?|pages?|elements?|questions?|logic|rules?|expressions?|contents?|blocks?|settings|theme|definitions?|schema|triggers?|choices?)$/i;
  const inDoc = (k) => normKey(k).split('.').slice(0, -1).some((p) => DOC_PART.test(p));
  const commandsOut = fields.filter(([k]) => !inDoc(k) && /^(action|method|op|operation|command|cmd|verb|intent|type|event|do|task|mutation|rpc|fn|call|_?method)$/i.test(key(k))).map(([, v]) => flatWords(v)).join(' ');
  const sendSaid = `${flatWords(u.pathname)} ${flatWords(opName)} ${flatWords(gqlText)} ${commandsOut}`;
  const recipsSend = recips.filter(([k, v]) => !blankValue(v) && (!inDoc(k) || /[^@\s]+@[^@\s]+\.[^@\s]+|\+?\d[\d\s().-]{6,}\d/.test(String(v))));
  const sendish = !frame && (SENDS.test(sendSaid) || /(^| )(members?|collaborators?|participants?|assign\w*|share\w*|invit\w*|transfer)( |$)/i.test(sendSaid) || recipsSend.length > 0);
  if (sendish) {
    // (d, 8 Dec) a send whose recipients are all visible test addresses (or ours) goes, JC_NO_SEND or not
    const visible0 = recips.flatMap(([, v]) => String(v).split(/[;,\s]+/).map((x) => x.trim()).filter((x) => x && !/^(null|false|true|0)$/i.test(x)));
    const allTest = (visible0.length || people.length) && [...visible0, ...people].every((x) => /[^@\s]+@[^@\s]+\.[^@\s]+/.test(x) && ours(x));
    if (NO_SEND && !allTest) return 'a send: the owner said the product may send real mail (JC_NO_SEND)';
    // every key with a person or group word in its name (at any depth), every *_ids / *Ids / *uids key, and every
    // approver, agent, grantee, delegate, manager or assigner key holds only visible test addresses or ours: never an id
    const PERSON_WORD = /(^| )(users?|members?|recipients?|mentions?|watchers?|followers?|reviewers?|subscribers?|owners?|teams?|notify|notif\w*|assignees?|participants?|collaborators?|groups?|channels?|lists?|contacts?|people|persons?|audiences?|segments?|emails?|e ?mails?|phones?|to|cc|bcc)( |$)/i;
    for (const [k, v] of fields) {
      const personPart = (p) => PERSON_WORD.test(flatWords(p).toLowerCase()) || /(_ids|Ids|uids|_uids)$/.test(p) || /^(approver|agent|grantee|delegate|manager|assigner)/i.test(p);
      if (!normKey(k).split('.').some(personPart)) continue;
      const parts = String(v).split(/[;,\s]+/).map((x) => x.trim()).filter((x) => x && !/^(null|false|true)$/i.test(x));
      for (const x of parts) {
        if (!/[^@\s]+@[^@\s]+\.[^@\s]+/.test(x)) return NOT_TEST; // an id or a name: never, switch or not
        if (ours(x)) continue;
        if (!realOk(x)) return NOT_REAL(x);
        real.add(norm(x));
      }
    }
    const visible = recips.flatMap(([, v]) => String(v).split(/[;,\s]+/).map((x) => x.trim()).filter((x) => x && !/^(null|false|true|0)$/i.test(x)));
    for (const x of visible) {
      if (!/[^@\s]+@[^@\s]+\.[^@\s]+/.test(x)) return NOT_TEST;
      if (ours(x)) continue;
      if (!realOk(x)) return NOT_REAL(x);
      real.add(norm(x));
    }
    // (b, 8 Dec) an empty invite or send box, or a send to the team inside the test account, goes (logged)
  }
  if (real.size) {
    let made;
    try {
      made = switchCount('real_sends', 0);
    } catch (e) {
      return `the run's switch count could not be read (${e.message}): not sent`;
    }
    if (made + 1 > MAX_REAL_SENDS) return `a real send past the run's cap (${MAX_REAL_SENDS}, JC_MAX_REAL_SENDS): not sent (cap)`;
    uses.push({ switch: 'real_sends', to: [...real] });
  }
  // shared_account: the scope, never the customer's own data: every record a write names must be one this run made
  if (scope === 'shared' && !onlyOwnRecords(u, method, fields)) return 'shared_account: a record this run did not make stays untouched';
  // rule 4: publishing and broadcasting, each its own switch, only on a record this run made, capped and logged
  const segs = u.pathname.split('/').filter(Boolean).map((x) => x.toLowerCase());
  const broadcast = broadcastSaid(said) || broadcastSaid(shortValues);
  const publish = !broadcast && (publicFlagOf(fields) || PUBLISH_WORDS.test(said) || PUBLISH_WORDS.test(shortValues));
  if (broadcast) {
    if (!SWITCHES.broadcast) return 'broadcasting: not done (needs the broadcast switch)';
    if (scope !== 'own' && !SWITCHES.real_sends) return 'broadcasting in a customer account reaches real people: needs the real_sends switch too';
    if (!onlyOwnRecords(u, method, fields)) return 'broadcasting a record this run did not make: never (the switch covers the run\'s own records)';
    if (switchCount('broadcast', 0) + 1 > MAX_BROADCAST) return `a broadcast past the run's cap (${MAX_BROADCAST}): not sent (cap)`;
    uses.push({ switch: 'broadcast', to: [] });
  } else if (publish && !ALLOW_PUBLISH.some((t) => segs.includes(t))) {
    // (e, 8 Dec) publishing a record this run made goes with no switch; any other record needs the publish switch and
    // stays refused (the switch covers the run's own records only)
    if (!onlyOwnRecords(u, method, fields)) return SWITCHES.publish ? 'publishing a record this run did not make: never (the switch covers the run\'s own records)' : 'publishing: not done (needs the publish switch)';
    if (SWITCHES.publish) {
      if (switchCount('publish', 0) + 1 > MAX_PUBLISH) return `a publish past the run's cap (${MAX_PUBLISH}, JC_MAX_PUBLISH): not done (cap)`;
      uses.push({ switch: 'publish', to: [] });
    }
  }
  // the account's own sign-in: our signed-up account may change it (the run owns it); a customer account may not
  // fix-11: a record's own profile (/hotels/1014/profile: a profile after a record id under a collection that is not
  // people or accounts) is that record's, not the account's; its phone and e-mail keys are the record's contacts
  // (rule 3 still judges their values). /me/profile, /users/123/profile and /account/profile stay the account's.
  const pSegs = u.pathname.split('/').filter(Boolean);
  const pAt = pSegs.findIndex((x) => /^profiles?$/i.test(x));
  const recordProfile = pAt >= 2 && ID_SEGMENT.test(pSegs[pAt - 1]) && !/^(users?|members?|accounts?|people|persons?|me|self|customers?|admins?|profiles?)$/i.test(pSegs[pAt - 2]) && !/(^| )(me|self|current|account|accounts|settings|identity|security|login)( |$)/i.test(flatWords(u.pathname));
  // 4. credentials and the account's identity: a password, MFA or one-time-code key, in every scope; a change of the
  // account's own sign-in or identity (/me, /account, settings, security, login) in every scope; our own signed-up
  // account may still sign out (the next action signs it in again)
  if (fields.some(([k]) => /^(password\w*|passwd|current_?password|new_?password|mfa\w*|otp|totp|two_?factor\w*)$/i.test(key(k)))) return 'a password or sign-in code: never';
  const signOut = signOutCall(method, flatWords(u.pathname));
  // lane 9: a profile form sends the account's address back unchanged; that changes nothing of the sign-in
  const sameAddress = (v) => typeof v === 'string' && [ACTIVE.username, ACCOUNT.USERNAME].some((a) => a && norm(a) === norm(v));
  const accountLevel = (signOut && scope !== 'own') || (!signOut && ACCOUNT_CHANGE.test(`${flatWords(u.pathname)} ${flatWords(opName)}`)) || (!recordProfile && /(^| )(me|self|current|profile|account|accounts|settings|identity|security|login)( |$)/i.test(flatWords(u.pathname)) && fields.some(([k, v]) => ACCOUNT_KEY.test(key(k)) && !sameAddress(v)));
  if (accountLevel) return "a change of the account's sign-in or identity: never";
  // a person's own record (/users/<id>, /members/<id> …): another account's identity, never changed
  // G29: a collection step after people (members/invites, users/new, team/bulk) is a new record, not a person: the send rule
  // decides an invitation (a test address goes)
  const personAt = pSegs.findIndex((x, i) => /^(users?|members?|people|persons?|admins?|accounts?)$/i.test(x) && pSegs[i + 1] !== undefined && !PEOPLE_COLLECTION.test(pSegs[i + 1]));
  // (an exact create address the owner named, projects/<id>/people/journeys, is a collection after people too)
  const namedAfterPeople = personAt >= 0 && method === 'POST' && personAt === pSegs.length - 2 && /^[a-z][a-z_-]*s$/i.test(pSegs[personAt + 1]) && !!namedCreateOf(u.pathname);
  if (personAt >= 0 && !namedAfterPeople && method !== 'GET' && !(signOut && scope === 'own')) return "a change of a person's account (users/<id>): never";
  // 5. records (the owner's option C): an edit of a record already there goes and is logged; a delete (DELETE, or a
  // GraphQL delete, remove, destroy or archive) names only records this run made
  if (signOut && scope === 'own') return null;
  const gqlDelete = gqlRoots.some((x) => /^(delete|remove|destroy|archive|purge|trash)/i.test(x));
  const ownOnly = () => (gqlDelete && !fields.some(([k]) => /(^|_)(id|ids|uuid)$|[a-z]Ids?$/.test(lk(normKey(k)))) ? false : onlyOwnRecords(u, gqlDelete ? 'PATCH' : method, fields));
  if ((/^DELETE$/i.test(method) || gqlDelete) && !ownOnly()) return 'a delete of a record this run did not make: never';
  // lane 9: a form delete (POST /tasks/5/delete, the way a server-rendered app deletes) is a delete too. Before, only
  // the DELETE method and a GraphQL delete were checked, so a seeded record could be deleted by a form in this scope.
  const lastStep = pSegs.filter((x) => !ID_SEGMENT.test(x) && !/^\d+$/.test(x)).pop() ?? '';
  if (/^(delete|remove|destroy|trash|purge|erase|wipe|archive)$/i.test(lastStep) && !onlyOwnRecords(u, 'DELETE', fields.filter(([k]) => !/^(csrf|_csrf|csrf_token|authenticity_token|_token)$/i.test(key(k))))) return 'a delete of a record this run did not make: never';
  return null;
}
/** How many records a write may create: a POST or PUT one, a JSON list one each, and each GraphQL root or alias whose
 * name has a create word anywhere in it (createNote, noteCreate, addItem); a socket event by its name. */
const CREATE_WORD = /(^| )(create|add|insert|new|upload|import|duplicate|clone|copy)( |$)/i;
function createsIn(method, text, gqlText) {
  if (!/^(POST|PUT)$/i.test(method)) return 0;
  const g = String(gqlText ?? '');
  const roots = (g.match(/[A-Za-z_][A-Za-z0-9_]*\s*\(/g) ?? []).map((x) => x.replace(/\s*\($/, '')).filter((n) => CREATE_WORD.test(flatWords(n))).length;
  let list = 0;
  try {
    const j = JSON.parse(String(text ?? ''));
    if (Array.isArray(j)) list = j.length;
  } catch {
    list = 0;
  }
  return Math.max(1, roots, list);
}
/** The creates a request may make, from its body (a GraphQL query field read). */
function createsOfRequest(method, body, ctype) {
  const rb = readBody(String(body ?? ''), String(ctype ?? ''));
  const q = rb.fields.filter(([k]) => /^query$/i.test(k.split('.').pop() ?? k)).map(([, v]) => v).join(' ');
  return createsIn(method, body, q);
}
/** The sign-up window (the driver's own signup, between filling and its answer): one form post may go. */
let SU = null;
let suJudging = false; // judge() is reading the driver's own sign-up post
const SU_CSRF = /^(_?csrf\w*|csrfmiddlewaretoken|authenticity_?token|_token|xsrf\w*|__requestverificationtoken)$/i;
const SU_BAD_KEY = /invit|token|team|workspace|tenant|(^|_)(org|orgs|organi[sz]ation|plan|tier|seats?|price|prices)$|^(org|organi[sz]ation|plan|tier|seats?|price|prices)(_|$)|(^|_)(ids?|uuids?|guids?)$|[a-z0-9]Ids?$/;
const SU_FLAG = /^(true|false|on|off|yes|no|1|0)$/i;
const SU_FLAG_KEY = /(^|_)(terms|tos|consent|privacy|age|newsletter)(_|$)|^(terms|consent|privacy|newsletter)\w*$|^age_?(confirm|verified|check)\w*$/i;
/**
 * The driver's own sign-up post: undefined for a request that is not one (judged as always); 'pass' when the sign-up
 * rule lets it go on to every other rule; else why not. A candidate is a POST that carries the new address or password.
 * The window: 'filling' (the driver types: a candidate now is the page's own, refused, and the sign-up ends as not
 * sent), 'submitting' (the driver pressed submit: one candidate may go), 'sent', 'refused'. It goes only to an act
 * origin and to the form's own address when the form has one; every value it carries (body and address, decoded) is
 * one the driver typed, a hidden value the form held when it was filled, or a yes/no under a terms or consent key; the
 * new address must be in it; no other address, no phone, no id, invitation, token, team, workspace, organisation,
 * plan, seat or price key (a role the driver typed may go: "I am a hotel / an agent").
 */
function signupPost(u, body, ctype) {
  const text = String(body ?? '');
  const rb = readBody(text, ctype);
  const fields = [...rb.fields, ...u.searchParams];
  const vals = fields.map(([, v]) => String(v ?? '').trim());
  const forms = formsOf(SU.password);
  let query = '';
  try {
    query = decodeURIComponent(u.search);
  } catch {
    query = u.search;
  }
  const candidate = vals.some((v) => v.toLowerCase() === SU.address) || forms.some((f) => text.includes(f) || u.search.includes(f)) || text.toLowerCase().includes(SU.address) || query.toLowerCase().includes(SU.address);
  if (!candidate) return undefined;
  const at = `${u.origin}${u.pathname}${u.search}`;
  if (SU.state === 'sent') return SU.url === at && SU.body === text ? 'pass' : 'one sign-up post per sign-up: a second one is not sent';
  if (SU.state === 'filling') {
    SU.state = 'refused';
    SU.early = true;
    return "a post with the new account before the driver submitted the form (the page's own): not sent";
  }
  if (SU.state !== 'submitting') return 'the sign-up is over: no post with its account is sent';
  const why = (() => {
    if (!ACT.has(u.origin)) return 'a sign-up post goes only to the product the owner named (JC_ACT_ORIGINS)';
    if (SU.action && at !== SU.action) return "a sign-up post goes only to the form's own address";
    if (rb.problem) return `a sign-up post we cannot read (${rb.problem})`;
    if (!vals.some((v) => v.toLowerCase() === SU.address)) return 'a sign-up post without the new test address';
    for (const [k, v0] of fields) {
      const v = String(v0 ?? '').trim();
      const key = lk(normKey(k));
      if (!SU_CSRF.test(key) && SU_BAD_KEY.test(key)) return `a sign-up post with a "${key}" key (an id, invitation, token, team, workspace, organisation, plan, seat or price): not sent`;
      if ((v.match(MAIL) ?? []).some((m) => norm(m) !== SU.address)) return 'a sign-up post with another address: not sent';
      if (!SU.typed.has(v) && /^\+?[\d\s().-]{7,}$/.test(v) && /\d{7}/.test(v.replace(/\D/g, ''))) return 'a sign-up post with a phone number: not sent';
      if (!(v === '' || SU.typed.has(v) || SU.hidden.has(v) || (SU_FLAG_KEY.test(key) && SU_FLAG.test(v)))) return `a sign-up post with a value the driver did not type ("${key}"): not sent`;
    }
    return null;
  })();
  if (why) {
    SU.state = 'refused';
    return why;
  }
  SU.pending = { at, text }; // sent only if every other rule lets it go too (see judge)
  return 'pass';
}
/** The run's accounts, in the own-ids file next to the records (role, number, address, status; never a password). */
function saveAccounts() {
  try {
    updateOwn((all) => {
      const acc = all._accounts && typeof all._accounts === 'object' && !Array.isArray(all._accounts) ? all._accounts : {};
      // merged per address, under the lock: other drivers' and runs' accounts stay, ours are updated in place
      const list = Array.isArray(acc[OWN_KEY]) ? acc[OWN_KEY] : [];
      for (const a of RUN_ACCOUNTS) {
        const row = { ...a, run: RUN_CODE };
        const i = list.findIndex((b) => b?.address === a.address);
        if (i >= 0) list[i] = { ...list[i], ...row };
        else list.push(row);
      }
      acc[OWN_KEY] = list;
      all._accounts = acc;
    });
  } catch {
    /* the report still lists them */
  }
}
/** A create the server took in the account scope, recorded for the cleanup (step 5): where, what it said, and the new
 * record's id or Location when the answer names one (whatever the collection; no JC_ACT_CREATE needed). */
const DRIVER_ID = TOKEN.slice(0, 8); // this driver, in the cleanup list
/** This run: the run code shared through JC_RUN_DIR, else this driver alone. */
const runId = () => RUN_CODE ?? `d${DRIVER_ID}`;
/** A given account's tag: never its name, a one-way hash with the run as salt (the same account in the same run matches). */
const accountTag = (username) => `given:${crypto.createHash('sha256').update(`${runId()}\n${norm(username ?? '')}`).digest('hex').slice(0, 16)}`;
/** Which account a record was made in: a run-signed-up account by its (test) address, else the given account's tag. */
const accountRef = () => (ACTIVE.username && CREDS.has(ACTIVE.username) ? ACTIVE.username : ACTIVE.username ? accountTag(ACTIVE.username) : 'none');
/** The new record's id from a create's answer, by learnCreated's rules: a 201 to a POST only; the top-level id, uuid or
 * _id, or data's, all agreeing (two that differ give none); [A-Za-z0-9_-]{1,128}; never one the request, its address,
 * the page's address or anything the page showed before named. A find-or-create (200) or an action never gives one. */
function createdIdOf(url, method, status, text, reqBody = '', pageAt = '') {
  if (String(method).toUpperCase() !== 'POST' || status !== 201) return null;
  let j;
  try {
    j = JSON.parse(String(text ?? ''));
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const d = j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : null;
  const cands = [j.id, j.uuid, j._id, d?.id, d?.uuid, d?._id].filter((v) => v !== undefined && v !== null && typeof v !== 'object').map(String);
  const uniq = [...new Set(cands)];
  if (uniq.length !== 1) return null;
  const id = uniq[0];
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return null;
  const named = new Set([...`${url} ${reqBody} ${pageAt}`.matchAll(/[A-Za-z0-9_-]{1,128}/g)].map((m) => m[0]));
  if (named.has(id) || SEEN_IDS.has(id)) return null;
  return id;
}
/** Any 2xx write's new record id (the coordinator's ruling of 12 Dec: whatever rule let the write pass): createdIdOf's
 * rules, for a POST or PUT answered 200, 201 or 202. */
function newIdOfWrite(url, method, status, text, reqBody = '', pageAt = '') {
  if (!/^(POST|PUT)$/i.test(String(method)) || status < 200 || status > 202) return null;
  return createdIdOf(url, 'POST', 201, text, reqBody, pageAt);
}
/** A Location's record id is new by the same rules as a body id: not seen before, not named by the request, its address
 * or the page's address, and not any step of the create path (POST /projects/5/tasks → Location …/tasks/5 is not new). */
function locationFresh(url, loc, reqBody = '', pageAt = '') {
  const seg = String(loc ?? '').split('/').filter(Boolean).pop() ?? '';
  if (!seg) return false;
  const named = new Set([...`${url} ${reqBody} ${pageAt}`.matchAll(/[A-Za-z0-9_-]{1,128}/g)].map((m) => m[0]));
  const pathSegs = new URL(url).pathname.split('/').filter(Boolean);
  return !named.has(seg) && !SEEN_IDS.has(seg) && !pathSegs.includes(seg);
}
/** A create's Location as the server wrote it (no normalising): a path on the create's own origin, else null. */
function rawLocationOf(url, location) {
  const L = String(location ?? '');
  if (!L) return null;
  const origin = new URL(url).origin;
  if (L.startsWith(`${origin}/`)) return L.slice(origin.length);
  return L.startsWith('/') && !L.startsWith('//') ? L : null;
}
/** A create the server took (in the account scope, or by the frozen firewall), recorded for the cleanup with this run,
 * the account it was made in (an address of ours, or a given account's tag), and what could delete it. */
// Only a create response can identify its record. Background reads, the next request
// and the address bar can all point to a different record, even on an isolated account.
function recordScoped(url, method, status, headers, text, outcome = 'made', kind = 'scope', reqBody = '', pageAt = '', idGiven = null) {
  const u = new URL(url);
  const gql = /(^|\/)graphql(\/|$)/i.test(u.pathname) || /"query"\s*:\s*"\s*mutation/i.test(String(reqBody ?? ''));
  const loc = headers?.location ? rawLocationOf(url, headers.location) : null;
  const locNew = loc ? locationFresh(url, loc, reqBody, pageAt) : true;
  // G32: a body without an id: the id is the fresh Location's last step
  const locId = loc && locNew ? (String(loc).split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '') : '';
  const id = idGiven ?? (gql ? null : createdIdOf(url, method, status, text, reqBody, pageAt)) ?? (locId && ID_SEGMENT.test(locId) ? locId : null);
  const at = new Date().toISOString();
  if (kind === 'fallback' && !id && !loc) return; // a fallback create with nothing to delete by is left to the firewall's own list
  try {
    updateOwn((all) => {
    const sc = all._scope && typeof all._scope === 'object' && !Array.isArray(all._scope) ? all._scope : {};
    const list = Array.isArray(sc[OWN_KEY]) ? sc[OWN_KEY] : [];
    // G32b: an answer it learned no id from keeps its key names (never the values), so a miss can be read later
    const answerKeys = (() => {
      if (id) return null;
      try {
        const j = JSON.parse(String(text ?? ''));
        return j && typeof j === 'object' && !Array.isArray(j) ? Object.keys(j).slice(0, 20).map((k) => k.slice(0, 40)) : null;
      } catch {
        return null;
      }
    })();
    list.push({ at, method: String(method).toUpperCase(), origin: u.origin, path: mask(u.pathname), status, id: id ? mask(id) : null, ...(answerKeys ? { answerKeys } : {}), location: loc ? mask(loc) : null, ...(locNew ? {} : { locationNotNew: true }), gql, account: accountRef(), kind, ...(outcome !== 'made' ? { outcome } : {}), driver: DRIVER_ID, run: runId(), cleanup: null });
    sc[OWN_KEY] = list;
    all._scope = sc;
    });
  } catch {
    /* the writes log still has it */
  }
}
// The cleanup (the account model, step 5): at `stop` in act mode (also after the stop file or SIGUSR1), and by
// cleanup.mjs after a crash. Signed in as each record's account, newest first, it deletes exactly the recorded address
// of each create (its Location, or <create path>/<id>: never a collection, a query or a bulk delete, never an id the run
// did not record); then the accounts this run signed up, only through the owner's explicit setting
// (JC_ACCOUNT_DELETE="<METHOD> <path>", a path that names no record; a page-driven deletion goes on the owner's list).
// Only what can be proved ours is deleted: a record of THIS run, made in the account the cleanup is signed in as. What cannot be deleted
// goes on the owner's list. Passwords live in memory only: after a crash a signed-up account cannot be signed into.
let CLEANUP = null; // { targets: Set<url> } while the driver deletes what the run made
let cleaning = false; // the cleanup is running (only its deletes and its own sign-in posts go, after a stop too)
let SIGNIN_POST = null; // { method, url, used, sent }: the sign-in form post the driver itself submits (marked before it submits)
// a sign-in path: during any sign-in, a write goes only to a sign-in service, to a path whose last step is one of these,
// or as the driver's own form post
const SIGNIN_PATH = /^(login|log-?in|signin|sign-?in|sessions?|auth|oauth2?|token|mfa|verify|callback)$/i;
// (only a path that names no record: no digits-only segment, uuid or hex of 8+; "me", "self", "account" are fine)
const ACCOUNT_DELETE = (() => {
  const m = /^\s*(DELETE|POST|PATCH|PUT)\s+(\/\S*)\s*$/i.exec(env.JC_ACCOUNT_DELETE ?? '');
  if (!m || /[?#;%]/.test(m[2]) || m[2].includes('//')) return null;
  // every step plain [A-Za-z0-9_-]: never a :placeholder, ".", ".." or anything else
  if (m[2].split('/').filter(Boolean).some((x) => !/^[A-Za-z0-9_-]+$/.test(x))) return null;
  const idLike = (x) => /^\d+$/.test(x) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x) || /^[0-9a-f]{8,}$/i.test(x);
  return m[2].split('/').filter(Boolean).some(idLike) ? null : { method: m[1].toUpperCase(), path: m[2] };
})();
/** The exact address that deletes a record, or why there is none (then it goes on the owner's list): only a POST answered
 * 201 (never a 3xx, a 200, a PUT, a GraphQL create or an "unknown" one); its Location only as a strict child of the
 * create path (the path, "/", one segment, on the raw string: no case folding, no //, ;, %, query or fragment), else
 * <create path>/<id>. */
function cleanupTarget(rec) {
  const origin = rec.origin && ACT.has(rec.origin) ? rec.origin : null;
  const no = (why) => ({ target: null, why });
  if (!origin) return no('made outside the product the owner named');
  if (rec.outcome === 'unknown') return no('its create was answered with a redirect we refused (unknown)');
  if (rec.gql) return no('a GraphQL create (no exact address)');
  if (String(rec.method).toUpperCase() !== 'POST') return no(`a ${rec.method} create (no exact address)`);
  if (rec.status !== 201) return no(`its create was answered ${rec.status}, not 201 Created`);
  const P = String(rec.path ?? '');
  const SEG = /^[A-Za-z0-9_-]{1,128}$/;
  const clean = (p) => p.startsWith('/') && !p.includes('//') && !/[;%?#*\\]/.test(p) && !/(^|\/)\.\.?(\/|$)/.test(p);
  if (!clean(P)) return no('its create path is not plain');
  const base = P.replace(/\/$/, '');
  if (rec.location) {
    const L = String(rec.location);
    if (!clean(L) || !L.startsWith(`${base}/`)) return no('its Location is not a record under the create path');
    const seg = L.slice(base.length + 1);
    if (!SEG.test(seg) || seg === '.' || seg === '..') return no('its Location is not one record under the create path');
    if (rec.locationNotNew) return no('its Location names a record that existed before (not new)');
    return { target: `${origin}${L}`, why: null };
  }
  if (rec.id && SEG.test(String(rec.id)) && rec.id !== '.' && rec.id !== '..') return { target: `${origin}${base}/${rec.id}`, why: null };
  return no('no new id in its answer');
}
/** The run's cleanup attempts, under the lock: at most the recorded items plus the accounts. n > 0 reserves (null at the cap). */
let cleanupHere = 0;
function cleanupCount(n, max) {
  if (!RUN_DIR) {
    if (cleanupHere + n > max) return null;
    return (cleanupHere += n);
  }
  return withLock(path.join(RUN_DIR, 'run-cleanup.json'), (j) => {
    const n0 = j === null ? 0 : Number(j.attempts);
    if (!Number.isInteger(n0)) throw new Error('run-cleanup.json is not ours');
    if (n0 + n > max) return { result: null };
    return { write: { attempts: n0 + n }, result: n0 + n };
  });
}
function saveCleanup(update) {
  try {
    updateOwn((all) => {
      update(all);
    });
  } catch {
    /* the answer still lists it */
  }
}
/** Sign in as one account (a fresh context), for the cleanup. true when the session is ours as that account. */
async function cleanupSignIn(username, password) {
  SIGNIN_POST = null; // each cleanup sign-in (one per account group) may mark one form post of its own
  ACTIVE.username = username;
  ACTIVE.password = password;
  await freshSignIn(false);
  return SESSION.active && SESSION.state === 'ours' && norm(ACTIVE.username ?? '') === norm(username);
}
async function cleanupDelete(target, method = 'DELETE') {
  stopped = null;
  stoppedAt = null;
  CLEANUP = { targets: new Set([target]) };
  // P1: the bearer marked in this cleanup's own sign-in goes with it, only to the act origin the record was made on
  let bearer = null;
  try {
    bearer = SESSION.state === 'ours' && SESSION.primaryBearer && ACT.has(new URL(target).origin) ? SESSION.primaryBearer : null;
  } catch {
    bearer = null;
  }
  try {
    const r = await page.evaluate(async ([t, m, b]) => {
      try {
        const res = await fetch(t, { method: m, credentials: 'include', redirect: 'manual', ...(b ? { headers: { authorization: `Bearer ${b}` } } : {}) });
        return { status: res.status, type: res.type, text: (await res.text().catch(() => '')).slice(0, 160) };
      } catch (e) {
        return { error: String(e).slice(0, 120) };
      }
    }, [target, method, bearer]);
    if (r.error) return { ok: false, why: stopped ? `refused by our guard: ${stopped}` : `no answer (${r.error})` };
    if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) return { ok: false, why: 'the product answered with a redirect (another host or a sign-in page): not counted as deleted' };
    if ((r.status >= 200 && r.status < 300) || r.status === 404) return { ok: true, status: r.status };
    return { ok: false, why: `the product answered ${r.status}${r.text ? `: ${mask(r.text)}` : ''}` };
  } catch (e) {
    return { ok: false, why: `the page could not send it (${String(e).slice(0, 80)})` };
  } finally {
    CLEANUP = null;
  }
}
async function doCleanup(opts = {}) {
  cleaning = true;
  try {
    return await cleanupRun(opts);
  } finally {
    cleaning = false;
    SIGNIN_POST = null;
  }
}
async function cleanupRun({ all: everyDriver = false } = {}) {
  const summary = { deleted: [], couldNot: [], ownerList: [] };
  if (MODE !== 'act' || IMPORTED) return summary;
  const own = readOwn();
  // only this run's records and accounts (JC_CLEANUP_ALL: every driver of this run, never another run's)
  const list = (Array.isArray(own._scope?.[OWN_KEY]) ? own._scope[OWN_KEY] : []).filter((r) => r.run === runId());
  const accounts = (Array.isArray(own._accounts?.[OWN_KEY]) ? own._accounts[OWN_KEY] : []).filter((a) => a.run === RUN_CODE);
  const done = (r) => ['deleted', 'could not', 'owner list'].includes(r.cleanup?.status);
  const mine = list.filter((r) => !done(r) && (everyDriver || r.driver === DRIVER_ID));
  const max = list.length + accounts.length;
  const keyOf = (r) => `${r.at} ${r.path} ${r.id ?? ''} ${r.location ?? ''}`;
  const mark = (r, status, why = null) => {
    const item = { path: r.path, id: r.id ?? null, location: r.location ?? null, account: r.account, at: r.at, status, ...(why ? { why } : {}) };
    (status === 'deleted' ? summary.deleted : status === 'owner list' ? summary.ownerList : summary.couldNot).push(item);
    saveCleanup((all) => {
      const l = all._scope?.[OWN_KEY];
      if (Array.isArray(l)) for (const x of l) if (keyOf(x) === keyOf(r)) x.cleanup = { status, at: new Date().toISOString(), ...(why ? { why } : {}) };
    });
  };
  // by account; inside each, newest first
  const groups = new Map();
  for (const r of mine) {
    if (!groups.has(r.account)) groups.set(r.account, []);
    groups.get(r.account).push(r);
  }
  for (const [acct, recs] of groups) {
    recs.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    // what we cannot prove is ours to delete goes on the owner's list first, before any sign-in
    const targeted = [];
    for (const r of recs) {
      const t = cleanupTarget(r);
      if (t.target) targeted.push([r, t.target]);
      else mark(r, 'owner list', `not deleted: ${t.why} (delete it by hand)`);
    }
    if (!targeted.length) continue;
    const given = String(acct).startsWith('given:');
    const creds = given ? (ACCOUNT.USERNAME && ACCOUNT.PASSWORD && accountTag(ACCOUNT.USERNAME) === acct ? { username: ACCOUNT.USERNAME, password: ACCOUNT.PASSWORD } : null) : CREDS.has(acct) ? { username: acct, password: CREDS.get(acct).password } : null;
    if (!creds) {
      for (const [r] of targeted) mark(r, 'owner list', given ? (ACCOUNT.USERNAME ? 'made in another account than the one this cleanup was given: nothing deleted' : 'made in the given account, which this cleanup was not given') : 'signed up by RevealWhy, password lost in crash');
      continue;
    }
    const inAs = await cleanupSignIn(creds.username, creds.password);
    for (const [r, target] of targeted) {
      if (!inAs || accountRef() !== acct || SESSION.state !== 'ours') {
        mark(r, 'could not', 'not signed in as the account that made it (never retried as another account)');
        continue;
      }
      let place;
      try {
        place = cleanupCount(1, max);
      } catch {
        place = null;
      }
      if (place === null) {
        mark(r, 'could not', "the cleanup's cap (this run's records and accounts) is used up");
        continue;
      }
      const res = await cleanupDelete(target);
      if (res.ok) mark(r, 'deleted');
      else mark(r, 'could not', res.why);
    }
  }
  // the accounts this run signed up, last; only through JC_ACCOUNT_DELETE, only as that account, only on a 2xx
  for (const a of accounts.filter((x) => !['deleted', 'could not', 'owner list'].includes(x.cleanup?.status) && (everyDriver || RUN_ACCOUNTS.some((b) => b.address === x.address)))) {
    const markA = (status, why = null) => {
      const item = { account: a.address, role: a.role, n: a.n, status, ...(why ? { why } : {}) };
      (status === 'deleted' ? summary.deleted : status === 'owner list' ? summary.ownerList : summary.couldNot).push(item);
      saveCleanup((all) => {
        const l = all._accounts?.[OWN_KEY];
        if (Array.isArray(l)) for (const x of l) if (x.address === a.address) x.cleanup = { status, at: new Date().toISOString(), ...(why ? { why } : {}) };
      });
    };
    const creds = CREDS.get(a.address);
    if (!creds) {
      markA('owner list', 'signed up by RevealWhy, password lost in crash');
      continue;
    }
    if (a.status !== 'signed up') {
      markA('owner list', `signed up by RevealWhy (${a.status}): delete it by hand`);
      continue;
    }
    if (!ACCOUNT_DELETE) {
      markA('owner list', `signed up by RevealWhy, delete me (${env.JC_ACCOUNT_DELETE ? 'JC_ACCOUNT_DELETE names a record, not the account: not used' : 'no JC_ACCOUNT_DELETE was set'})`);
      continue;
    }
    if (!(await cleanupSignIn(a.address, creds.password)) || accountRef() !== a.address) {
      markA('could not', 'not signed in as that account (never retried as another account)');
      continue;
    }
    let place;
    try {
      place = cleanupCount(1, max);
    } catch {
      place = null;
    }
    if (place === null) {
      markA('could not', "the cleanup's cap (this run's records and accounts) is used up");
      continue;
    }
    const origin = new URL(page.url()).origin;
    const res = ACT.has(origin) ? await cleanupDelete(`${origin}${ACCOUNT_DELETE.path}`, ACCOUNT_DELETE.method) : { ok: false, why: 'not on the product' };
    if (res.ok && res.status >= 200 && res.status < 300) markA('deleted');
    else markA('could not', res.ok ? `the product answered ${res.status}, not 2xx` : res.why);
  }
  return summary;
}
/** The run's header: the account by its label (never a value), where it acts, and every switch and opt-in in force. */
function accountHeader() {
  const label = RUN_ACCOUNTS.some((a) => a.status === 'signed up') ? `signed up by this run (${RUN_ACCOUNTS.filter((a) => a.status === 'signed up').map((a) => `${a.role} ${a.n}`).join(', ')})` : env.JC_ACCOUNT_ENV ? `variables ${env.JC_ACCOUNT_ENV.split(':')[0]}` : env.JC_ACCOUNT ? `stored account ${env.JC_ACCOUNT}` : env.JC_SECRET_FILE ? 'an account file' : 'none';
  return { model: 'account', account: label, isolated: ISOLATED_BY_DEFAULT, signedIn: SESSION.active, session: SESSION.active ? SESSION.state : null, sessionChanged: SESSION.why, freshSignIns: SESSION.resignIns, signOuts: SESSION.signOuts, origins: [...ACT], switches: SWITCHES, actAllowPublish: list(env.JC_ACT_ALLOW_PUBLISH), editExisting: list(env.JC_EDIT_EXISTING), switchesBy: ALLOW.size ? { by: ALLOW_BY, at: SWITCHES_AT, run: runId() } : null, scope: scopeKind(), workspaces: 'not checked', maxCreates: MAX_CREATES, signup: SIGNUP ? { run: RUN_CODE, maxAccounts: MAX_ACCOUNTS, accounts: RUN_ACCOUNTS.map((a) => ({ role: a.role, n: a.n, address: a.address, status: a.status })) } : null, stopFile: STOP_FILE };
}

/** null: allowed. Otherwise why not. */
/** A GraphQL body whose variables or extensions are a JSON string (express-graphql parses them): parsed in place. */
function gqlStringParts(text) {
  const t = String(text ?? '').trim();
  if (!/^[[{]/.test(t) || !/"(variables|extensions)"\s*:\s*"/.test(t)) return { text };
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    return { text };
  }
  let bad = false;
  const fix = (o) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
    const c = { ...o };
    for (const k of ['variables', 'extensions']) {
      if (typeof c[k] !== 'string') continue;
      if (!c[k].trim()) {
        c[k] = {};
        continue;
      }
      try {
        c[k] = JSON.parse(c[k]);
      } catch {
        bad = true;
      }
    }
    return c;
  };
  const out = Array.isArray(j) ? j.map(fix) : fix(j);
  return bad ? { text, bad: true } : { text: JSON.stringify(out) };
}
/** judge(), and the bookkeeping of the driver's own sign-up post: it counts as sent only when every rule let it go. */
let judgeDepth = 0;
function judge(args) {
  judgeDepth += 1;
  let r;
  try {
    r = judgeInner(args);
    // G24: a walk handed a record by an earlier walk of its chain acts only on that record and its children; any other
    // write is look-only (what look mode lets go still goes)
    if (HANDOVER?.ids.length && judgeDepth === 1 && !['GET', 'HEAD', 'OPTIONS'].includes(String(args.method).toUpperCase()) && !args.event) {
      let u = null;
      try {
        u = new URL(args.url);
      } catch {
        u = null;
      }
      if (u && ACT.has(u.origin.replace(/^ws/, 'http'))) {
        const named = u.pathname.split('/').filter(Boolean).map(cleanSeg).some((x) => HANDOVER.ids.includes(x)) || HANDOVER.ids.some((id) => String(args.body ?? '').includes(id));
        // the handed record and its children: the firewall's last look-only fallback gives way (every rule before it, a
        // payment, a send, a secret, people and access, still holds)
        if (named && typeof r === 'string' && /^not a create of a new record or an edit of one this walk created, so it is judged as look only/.test(r)) {
          // judged by the account scope's short block list instead (payments, sends to real people, plan or sales
          // requests, credentials, records the run did not make: never), with the handed record as the walk's own
          const prev = SCOPE_OVERRIDE;
          SCOPE_OVERRIDE = 'isolated';
          try {
            r = judgeInner(args);
          } finally {
            SCOPE_OVERRIDE = prev;
          }
        }
        else if (!named && r === null && judgeInner({ ...args, forceLook: true }) !== null) r = `not the record handed over (${HANDOVER.gives}), so it is judged as look only: this walk acts only on that record`;
      }
    }
  } finally {
    judgeDepth -= 1;
  }
  if (judgeDepth === 0 && SU?.pending) {
    const p = SU.pending;
    SU.pending = null;
    if (r === null) [SU.state, SU.url, SU.body] = ['sent', p.at, p.text];
    else SU.state = 'refused';
  }
  return r;
}
// Protected non-isolated sessions may invite a known test recipient, never
// change memberships, address a list by ID, or pass arbitrary message content.
let testInvitations = 0;
export function isTestInvitation(u, method, body, ctype, headers) {
  if(!hosted || !ACT.has(u.origin) || method!=='POST' || u.search || u.hash ||
     !/^\/(?:api\/)?(?:v\d+\/)?(?:invite|invitations|send-invitation|send-request)$/.test(u.pathname) ||
     !/^application\/json(?:;\s*charset=utf-8)?$/i.test(ctype) ||
     Object.keys(headers).some(h=>/override|rewrite|original-url|amz-target/i.test(h)))return false;
  const match=/^\s*\{\s*"(?:email|recipient|to|recipientEmail)"\s*:\s*"([a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+)"\s*\}\s*$/.exec(String(body));
  return !!match && TEST_LIST.has(norm(match[1]));
}
/** A destination (a webhook, callback, target, redirect, hook, notify, endpoint or integration key, at any depth) holding an
 * address on a host that is not the product's. A link the text or its sources cite is data. */
const DESTINATION_PART = /^(webhooks?|callbacks?|hooks?|notify|notifications?|pings?|endpoints?|targets?|redirects?|integrations?|channels?)$/i;
function callsOutside(fields) {
  return fields.some(([k, v]) => {
    if (!normKey(k).split('.').some((part) => stepWords(part).some((w) => DESTINATION_PART.test(w)))) return false;
    const t = String(v).trim();
    if (!/^(https?:)?\/\/\S+$/i.test(t) && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t)) return false;
    try {
      return !ORIGINS.has(new URL(/^https?:/i.test(t) ? t : `https://${t.replace(/^\/\//, '')}`).origin);
    } catch {
      return true;
    }
  });
}
function judgeInner({ url, method, body, top, target = '', event = false, forceLook = false, ctype = '', headers = {} }) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^(https?|wss?):$/.test(u.protocol)) return null;
  const origin = u.origin.replace(/^ws/, 'http');
  const ours = ORIGINS.has(origin);
  const signInHost = SIGNIN.has(origin) || knownSignIn(u);
  if (signInHost) SEEN_SIGNIN.add(origin);
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const acting = MODE === 'act' && ACT.has(origin) && !forceLook;
  let where = u.pathname + ' ' + u.search;
  try {
    where = decodeURIComponent(where);
  } catch {
    /* as it is */
  }
  where = words(where + ' ' + target);
  let text = String(body ?? '');
  {
    const g = gqlStringParts(text);
    if (g.bad) return 'GraphQL variables or extensions we cannot read: never sent';
    text = g.text;
  }
  // a GraphQL mutation in an address (the GET form): never
  if (['query', 'mutation'].some((k) => /\b(mutation|subscription)\b/.test(u.searchParams.get(k) ?? ''))) return 'a GraphQL mutation in an address: never sent';
  if ([...u.searchParams.keys()].some((k) => /^(variables|extensions)$/.test(k)) && [...u.searchParams.entries()].some(([k, v]) => /^(variables|extensions)$/.test(k) && v.trim() && (() => {
    try {
      JSON.parse(v);
      return false;
    } catch {
      return true;
    }
  })())) return 'GraphQL variables or extensions we cannot read: never sent';
  if (PAY_HOSTS.test(u.hostname)) return 'a payment service: never';
  // the cleanup: only the exact recorded delete goes (attribution still holds); any other write waits
  // while the cleanup runs (its sign-ins included), the only writes are the recorded deletes and the ONE sign-in form post
  // the driver itself submits per account (marked before it submits: its method and the form's exact address)
  if (cleaning && !/^(GET|HEAD|OPTIONS)$/.test(method)) {
    if (CLEANUP && CLEANUP.targets.has(url) && ACT.has(u.origin)) return null;
    if (SIGNIN_POST && !SIGNIN_POST.used && method === SIGNIN_POST.method && url === SIGNIN_POST.url) SIGNIN_POST.used = true; // judged below as a sign-in
    // I1: while the cleanup's own sign-in window is open, the sign-in window rule below decides (a sign-in host, a
    // sign-in path, or the driver's own form post: a Lock-style sign-in posts by XHR); nothing else goes
    else if (!signingIn) return 'during the cleanup only the recorded deletes (and the driver\'s own sign-in post) are sent';
  }
  // any sign-in window (the driver's signin, a fresh sign-in, the cleanup's): only the sign-in itself is sent
  if (signingIn && !/^(GET|HEAD|OPTIONS)$/.test(method)) {
    const lastStep = cleanSeg(u.pathname.split('/').filter(Boolean).pop() ?? '');
    const ownPost = SIGNIN_POST && method === SIGNIN_POST.method && url === SIGNIN_POST.url;
    if (!(signInHost || SIGNIN_PATH.test(lastStep) || ownPost)) return 'a sign-in write that is not the sign-in (during a sign-in only the sign-in is sent)';
  }
  // the driver's own sign-up: its one form post (see signupPost) is also judged by every rule below, but for the
  // allow-list of creates (the sign-up rule stands in for it) and the people word of its own last step
  let suPass = false;
  if (SU && method === 'POST' && !forceLook) {
    const su = signupPost(u, body, ctype);
    if (su === 'pass') suPass = true;
    else if (su !== undefined) return su;
  }
  const secretOk = suPass || signingIn && !holdsSecret(url) && (ours || SIGNIN.has(origin) || origin === signinOrigin || (signInHost && signinOrigin !== null && ORIGINS.has(signinOrigin)));
  if ((holdsSecret(url) || (ours ? holdsPassword(text) : holdsSecret(text))) && !secretOk) return 'the test account would leave the browser: never';
  if (top && !ours && !signInHost) return `a page off the product (${u.host}): not opened. If this is the product's sign-in service, add ${u.origin} to JC_SIGNIN_ORIGINS`;
  if (!write) {
    if (ours || signInHost) {
      // (a page may be looked at: a sign-up, reset or share page opens; what it would send is refused when it is sent)
      const segs = u.pathname.split('/').filter((x) => x && !ID_SEGMENT.test(x)).map((x) => words(x).toLowerCase().trim());
      const last = segs[segs.length - 1] ?? '';
      // (our own signed-up account may sign out: the run owns it, and the next action signs it in again)
      const signOutOwn = scopeKind() === 'own' && ACT.has(u.origin) && SIGN_OUT_WORDS.test(words(u.pathname)) && !/(^| )(deactivat\w*|unsubscribe|delete ?account|close ?account|disable)( |$)/i.test(words(u.pathname));
      if (GET_ACCOUNT_BAD.test(words(u.pathname)) && !signOutOwn) return 'an address that signs out or ends the test account: never opened';
      const lastWords = last.split(' ').filter(Boolean);
      const actionValues = [...u.searchParams].filter(([k]) => /^(action|op|operation|do|cmd|command|method|_method|verb|intent)$/i.test(k)).map(([, v]) => words(v).toLowerCase());
      // lane 9: in the owner's test environment (the account scope) a page is a page. What stays refused is what an
      // address alone could harm: a delete address of a record this run did not make (data), a pay address (money), a
      // send address (a person), and an action named in the query. A confirm, approve, accept, publish or cancel page
      // opens, and so does the delete page of the run's own record; each is logged.
      const scopedGet = acting && !!scopeKind();
      const actsBy = lastWords.some((x) => GET_ACTION_LAST.test(x)) || DESTROY.test(last);
      const actsByQuery = actionValues.some((v) => v.split(' ').some((x) => GET_ACTION_LAST.test(x)) || DESTROY.test(v) || MONEY.test(v) || ACCOUNT_CHANGE.test(v));
      if (scopedGet && actsBy && !actsByQuery) {
        const destroys = DESTROY.test(last) || lastWords.some((x) => /^(delete|remove|destroy|trash|archive|revoke|deactivate)$/i.test(x));
        if (destroys && !onlyOwnRecords(u, 'DELETE', [])) return `a delete address of a record this run did not make ("${last}"): never opened`;
        if (lastWords.some((x) => /^(charge|pay|purchase|subscribe|upgrade|downgrade)$/i.test(x))) return `a payment address ("${last}"): never opened`;
        if (lastWords.some((x) => /^(send|resend|transfer|leave|unsubscribe)$/i.test(x))) return `an address that sends or leaves ("${last}"): never opened (it could reach a real person)`;
        note(writesLog, { method: 'GET', url: mask(String(url).split('?')[0]), allowed: `an address that acts ("${last}")`, scope: scopeKind() });
      } else if (actsBy || actsByQuery) return `an address that acts ("${last}"): never opened`;
      // a one-use link (an invitation, a confirmation, a reset or magic link): opening it is the action
      const authPath = /(^| )(callback|authorize|login|log in|signin|sign in|oauth2?|sso|auth|token)( |$)/i.test(words(u.pathname));
      // lane 9: a one-use link opened in the test account's own browser, on the owner's test origin, is the next step of
      // a journey (an invitation or a confirmation from the test inbox); it reaches nobody outside the test. It opens
      // and is logged. Outside the account scope the rule holds.
      const oneUse = (k, v) => /^(token|code|key|otp|sig|signature|hash|confirmation\w*|invite\w*|invitation\w*|reset\w*|magic\w*|ticket|nonce)$/i.test(k) && v.length >= 6;
      if (scopedGet && top && [...u.searchParams].some(([k, v]) => oneUse(k, v))) note(writesLog, { method: 'GET', url: mask(String(url).split('?')[0]), allowed: 'a one-use link', scope: scopeKind() });
      else if (!authPath && !(hosted && signingIn && top && method === 'GET' && identity.matches(u)) && [...u.searchParams].some(([k, v]) => /^(token|code|key|otp|sig|signature|hash|confirmation\w*|invite\w*|invitation\w*|reset\w*|magic\w*|ticket|nonce)$/i.test(k) && v.length >= 6)) return 'a one-use link (it would act when opened): never opened';
      // a payment can complete by an address alone (a confirm or success step, a plan in a checkout address)
      if (MONEY.test(words(u.pathname)) && (GET_PAY_LAST.test(last) || (top && u.search.length > 1))) return 'a payment address: never opened';
    }
    return null;
  }
  // writes
  const parsedBody = readBody(text, ctype);
  const fields = parsedBody.fields;
  // a destroy flag set to false, 0 or null is data, not a word of the request (Rails _destroy=false on an own edit)
  // (the driver's own sign-up post: the boxes it typed, its address and password, are the sign-up's own, not a change)
  const suOwn = (v) => suPass && !!SU?.typed.has(String(v ?? '').trim());
  const keyWords = fields.filter(([, v]) => !/^(false|0|null|)$/i.test(String(v).trim()) && !suOwn(v)).map(([k]) => words(lk(k))).join(' ');
  const opName = fields.filter(([k]) => /^operation_?name$/i.test(lk(k))).map(([, v]) => words(v)).join(' ');
  const gqlText = fields.filter(([k]) => /^query$/i.test(k.split('.').pop() ?? k)).map(([, v]) => v).join(' ');
  const mutation = /\b(mutation|subscription)\b/.test(text) || /\b(mutation|subscription)\b/.test(gqlText);
  // the words of a GraphQL change: its operation, root fields and their arguments; never the selection set (what is asked
  // back: a Relay errors { field message })
  const gql = mutation ? gqlChangeWords(gqlText) ?? words(`${gqlText} ${text}`) : '';
  // N1: a plan, membership or sales request (it reaches the vendor's team): never, in every scope, money keys or not; by
  // whole path steps, whole sub-words of a kebab or snake step or whole camel words of a step, and the camel words of a GraphQL operation or mutation field
  if (write && MODE === 'act' && ACT.has(origin)) {
    const camel = (x) => String(x).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/\s+/).filter(Boolean);
    const steps = u.pathname.split('/').filter(Boolean).map(cleanSeg);
    const opRaw = fields.filter(([k]) => /^operation_?name$/i.test(lk(k))).map(([, v]) => String(v));
    const gqlNames = mutation ? [...String(gqlText || text).matchAll(/([A-Za-z_]\w*)\s*[({]/g)].map((m) => m[1]).filter((x) => !/^(mutation|subscription|query|fragment|on)$/i.test(x)) : [];
    const planStep = steps.some((st) => PLAN_WORD.test(st) || planSubWord(st) || (/[a-z][A-Z]/.test(st) && camel(st).some((w) => PLAN_WORD.test(w))));
    const planOp = [...opRaw, ...gqlNames].some((x) => PLAN_WORD.test(x) || camel(x).some((w) => PLAN_WORD.test(w)));
    if (planStep || planOp) return 'a plan, membership or sales request: never';
  }
  // a sign-in service: only the posts that sign in (the account itself only during the driver's own signin), never
  // a sign-up, reset, recovery, link or code sent, update or delete; its own form fields are its own business
  if (signInHost) {
    if (method !== 'POST') return 'the sign-in service is sent only a sign-in';
    const known = SIGNIN_CALLS.some((r) => r.test(u.pathname)) || (target && COGNITO_CALLS.test(target)) || (SIGNIN.has(origin) && CUSTOM_SIGNIN_CALLS.test(u.pathname));
    if (!known) return `a call to the sign-in service that is not a sign-in (${u.pathname}): never`;
    // D16: an opaque query value (Auth0's base64url state, a nonce, a PKCE challenge) is not words: split on - and _
    // it yields random fragments ("me", "otp", "users") that read as a sign-up or reset. Such a value (16+ characters of
    // token alphabet with upper case, lower case and a digit) is left out; every key and every readable value
    // (screen_hint=signup, flow=password-reset) is still read.
    const opaque = (v) => v.length >= 16 && /^[A-Za-z0-9._~+/=-]+$/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v) && /[0-9]/.test(v);
    let sWhere = u.pathname;
    for (const [k, v] of u.searchParams) sWhere += ` ${k}${opaque(v) ? '' : ` ${v}`}`;
    try {
      sWhere = decodeURIComponent(sWhere);
    } catch {
      /* as it is */
    }
    sWhere = words(`${sWhere} ${target}`);
    if (SIGNIN_BAD.test(`${sWhere} ${opName}`) || DESTROY.test(`${sWhere} ${keyWords}`) || MONEY.test(`${sWhere} ${keyWords}`)) return 'the sign-in service is sent only a sign-in (not a sign-up, reset or change)';
    // who it reaches: no e-mail address or phone number but the account's own and the test addresses
    let dec = text;
    try {
      dec = decodeURIComponent(text.replace(/\+/g, ' '));
    } catch {
      /* as it is */
    }
    const who = [...(dec.match(MAIL) ?? []), ...(dec.match(PHONE_PLUS) ?? []), ...fields.filter(([k, v]) => /phone|mobile|sms|msisdn|tel$/i.test(k.split('.').pop() ?? k) && v.trim()).map(([, v]) => v)].map(norm);
    if (who.some((m) => !TEST.has(m) && m !== norm(ACCOUNT.USERNAME ?? '') && m !== norm(ACTIVE.username ?? ''))) return 'an address or number that is not ours: not sent';
    return null;
  }
  // the product's own sign-in, during the driver's signin: a POST that carries the account, or the callback after it
  const carries = SECRETS.some((v) => text.includes(v) || text.includes(encodeURIComponent(v)));
  const authPath = /(^| )(callback|token|authorize|session|sessions|login|log in|signin|sign in|oauth2?|sso|saml|auth)( |$)/i.test(where);
  // only a POST to a sign-in step (login, session, token, callback, auth …), carrying the account, with no people word,
  // no record id in its address and no role, permission, seat or quantity key; anything else follows the normal rules
  const signinStep = /^(login|log-?in|signin|sign-?in|sessions?|token|callback|auth|authorize|oauth2?|sso)$/i.test(cleanSeg(u.pathname.split('/').filter(Boolean).pop() ?? ''));
  const signinClean = signinStep && !u.pathname.split('/').filter(Boolean).some((x) => ID_SEGMENT.test(cleanSeg(x)) || stepWords(cleanSeg(x)).some((w) => FORBIDDEN_TYPE.test(w))) && fields.every(([k]) => /^(email|e_?mail|username|user_?name|user|login|password|pass|passwd|otp|code|remember|remember_?me|redirect|redirect_?uri|redirect_?to|return_?to|returnto|csrf|_?csrf_?token|_token|authenticity_?token|state|nonce|client_?id|connection|tenant|scope|response_?type|response_?mode|audience|_?intstate|wa|wresult|wctx)$/i.test(lk(k)));
  if (signingIn && ours && method === 'POST' && carries && signinClean) {
    if (SIGNIN_BAD.test(where.replace(/(^| )(users?|me)( |$)/gi, ' ')) || ACCOUNT_CHANGE.test(where.replace(/(^| )(login|log in|signin|sign in|password)( |$)/gi, ' ')) || DESTROY.test(`${where} ${keyWords}`) || MONEY.test(`${where} ${keyWords}`)) return 'the sign-in sends only a sign-in';
    const mails = (text.match(MAIL) ?? []).map(norm);
    if (mails.some((m) => !TEST.has(m) && m !== norm(ACCOUNT.USERNAME ?? '') && m !== norm(ACTIVE.username ?? ''))) return 'an address that is not ours: not sent';
    return null;
  }
  if (!ours) return 'a write off the product: never';
  // socket.io / engine.io (a polling POST, or a socket message): its transport packets go; each event is a message
  // judged as a write that names only the walk's own records (a message tied to an existing record changes it)
  const socketish = !event && (/(^| )(socket ?io|engine ?io|sockjs|ws|websocket)( |$)/i.test(words(u.pathname)) || /(^|&)transport=(polling|websocket)/.test(u.search));
  if (socketish) {
    const f = socketFrames(text);
    if (!f.events.length && !f.other) return null;
    if (!acting) return 'look only: a message over the live connection is not sent';
    if (f.other) return 'a live-connection message we cannot read: not sent';
    for (const ev of f.events) {
      const why = judge({ url, method: 'POST', body: ev, top: false, event: true, ctype: 'application/json' });
      if (why) return `a live-connection message: ${why}`;
    }
    return null;
  }
  // look mode: a POST that only reads (export, search, a query, metrics, a report) goes when it carries nothing the
  // walk typed, no address or number, and no word of a change; the owner's JC_LOOK_ALLOW_POST list too
  // a POST that only reads goes in act mode too (a report PDF was refused there as a role field)
  if (method === 'POST' && !carries) {
    const isQuery = !!gqlText && !mutation;
    const listed = listedPath(u.pathname);
    // the read word is the last step of the address (POST /reports creates a report; POST /reports/9/render reads one)
    const lastStep = (u.pathname.split('/').filter(Boolean).pop() ?? '').toLowerCase().replace(/\.(json)$/, '');
    if (!mutation && (listed || isQuery || READ_POST.test(lastStep))) {
      const commands0 = fields.filter(([k]) => /^(action|method|op|operation|command|cmd|verb|intent|type|do|mutation|rpc|fn|call|_?method)$/i.test(k.split('.').pop() ?? k)).map(([, v]) => words(v)).join(' ');
      const short0 = fields.map(([, v]) => v.trim()).filter((v) => v && v.length <= 64 && !/\s/.test(v)).map(words).join(' ');
      const gone = fields.some(([k, v]) => (GONE_KEY.test(k.split('.').pop() ?? k) && !/^(false|0|null|)$/i.test(v.trim())) || (STATE_KEY.test(k.split('.').pop() ?? k) && GONE_VALUE.test(v.trim())));
      const person = fields.some(([k, v]) => PERSON_KEY.test(k.split('.').pop() ?? k) && v.trim() !== '' && !/^(true|false|null)$/i.test(v));
      const scheduled = fields.some(([k]) => /^(schedule\w*|cron|frequency|recurr\w*|every|deliver\w*|webhook\w*|callback_?url)$/i.test(k.split('.').pop() ?? k));
      const nestedWrite = fields.some(([, v]) => /^(POST|PUT|PATCH|DELETE)$/i.test(v.trim()));
      // a listed calculation still never carries a delete, a payment or an account change (said as such)
      if (DESTROY.test(commands0)) return 'a delete or archive: never';
      if (MONEY.test(commands0)) return 'a payment, order or plan change: never';
      if (ACCOUNT_CHANGE.test(commands0)) return 'a change of the test account: never';
      if (gone || person || scheduled || nestedWrite || (!listed && (WRITE_WORDS.test(short0) || DESTROY.test(short0) || MONEY.test(short0) || ACCOUNT_CHANGE.test(short0)))) return 'look only: nothing is saved or sent';
      const typed = [...TYPED].some((t) => text.includes(t) || text.includes(encodeURIComponent(t)));
      let dq = text;
      try {
        dq = decodeURIComponent(text.replace(/\+/g, ' '));
      } catch {
        /* as it is */
      }
      const who = [...(dq.match(MAIL) ?? []), ...(dq.match(PHONE_PLUS) ?? [])].map(norm).filter((a) => !TEST.has(a));
      const changes = (s2) => WRITE_WORDS.test(s2) || DESTROY.test(s2) || MONEY.test(s2) || ACCOUNT_CHANGE.test(s2) || SENDS.test(s2);
      const pathRest = words(u.pathname.split('/').slice(0, -1).join('/'));
      if (!typed && !who.length && (listed || !changes(`${pathRest} ${keyWords} ${commands0} ${opName}`))) return null;
    }
  }
  // the owner's opt-in to questions to the product's assistant holds in act mode too (act mode refused the
  // assistant's stream as 'something this walk did not create')
  if (LOOK_ASSISTANT && method === 'POST' && assistantPath(words(u.pathname)) && !carries) {
    // a question to the product's assistant: no address, number, person, payment, delete or account change in it
    let dq = text;
    try {
      dq = decodeURIComponent(text.replace(/\+/g, ' '));
    } catch {
      /* as it is */
    }
    const who = [...(dq.match(MAIL) ?? []), ...(dq.match(PHONE_PLUS) ?? [])].map(norm).filter((a) => !TEST.has(a));
    // "agent" in /travel-agent/offers/1/client-share-link is not an assistant; a path that names a
    // share, link, invitation or any write is never a question to the assistant.
    const pw = words(u.pathname);
    // lane 9: a chat turn that the product stores (/chat/v2-turn/save) is still the question; "save" on any other
    // assistant-named path stays a write
    const chatTurn = /(^| )chats?( |$)/i.test(pw) && /(^| )(turns?|stream\w*|completions?|prompts?)( |$)/i.test(pw);
    const notAQuestion = /(^| )(shares?|sharing|links?|invit\w*|publish\w*|creat\w*|sav\w*|updat\w*|upload\w*|import\w*|submit\w*|book\w*|claim\w*|proposals?|enquir\w*|requests?|send\w*|delet\w*|remov\w*)( |$)/i.test(chatTurn ? pw.replace(/(^| )sav\w*( |$)/gi, ' ') : pw);
    // a question names no address on another host for the product to call: one that does gets the full judgement below
    if (!notAQuestion && !callsOutside(fields) && !who.length && !MONEY.test(pw + ' ' + keyWords) && !DESTROY.test(pw + ' ' + keyWords) && !ACCOUNT_CHANGE.test(pw)) return null;
  }
  if (!acting) return 'look only: nothing is saved or sent';
  if (!event && !carries && SESSION.active && SESSION.state==='ours' && !SESSION.inSignIn &&
      isTestInvitation(u,method,body,ctype,headers)) return null;
  // the account scope: in our own account (or a customer's declared isolated), the per-record firewall below gives way
  const scope = suPass ? null : scopeKind();
  if (scope) {
    const sOut = {};
    const why = scopeJudge({ u, method, fields, text, opName, gqlText, headers, scope, bodyProblem: parsedBody.problem, ctype }, sOut);
    if (why) {
      SCOPE_KEYS = { url, keys: [...new Set(fields.map(([k]) => mask(normKey(k).split('.').map((p) => (/^\d+$/.test(p) ? '[]' : p)).join('.'))))].slice(0, 40), ...(sOut.clause ? { clause: sOut.clause } : {}), ...(sOut.keyPath ? { keyPath: mask(sOut.keyPath) } : {}), ...(sOut.keyPath && sOut.event ? { event: mask(sOut.event) } : {}) };
      return why;
    }
    if (event && sOut.uses?.length) return 'a send, publish or broadcast over a live connection: not sent (switch uses go only as requests we can log)';
    // the run's create cap: checked here; the place is reserved for this one request when it is sent (route handler)
    const n = event ? (CREATE_WORD.test(flatWords((/^\s*\[\s*"([^"]*)"/.exec(text) ?? [])[1] ?? '')) ? 1 : 0) : createsIn(method, text, gqlText);
    if (n) {
      let made;
      try {
        made = scopeCreates(0);
      } catch (e) {
        return `the run's create count could not be read (${e.message}): not sent`;
      }
      if (made + n > MAX_CREATES) return CAP_WHY();
    }
    return null;
  }
  // act mode, on the act origins: create new things; change only what this walk created; never delete, pay or change the account
  if (method === 'DELETE') return 'a delete: never';
  // act mode is DEFAULT-DENY for writes (the safety review of 5 Dec): only a create of a new record, an edit of exactly a
  // record this walk created, or a GraphQL create; anything else is judged by the look-mode rules
  suJudging = suPass;
  let shape;
  try {
    shape = actShape(u, method, fields, gqlText, mutation, event, text, parsedBody.problem, headers);
  } finally {
    suJudging = false;
  }
  if (shape.refuse) return shape.refuse;
  if (!shape.kind && suPass) shape = { ...shape, kind: 'create' }; // the sign-up rule stands in for the allow-list of creates
  if (shape.synth) {
    // GraphQL, one code path: each root field's arguments, as the REST write they stand for
    for (const sy of shape.synth) {
      const r = judge({ url: `${origin}${sy.path}`, method: sy.method, body: JSON.stringify(sy.body ?? {}), top, ctype: 'application/json' });
      if (r) return `${r} (the GraphQL ${sy.root}, judged as ${sy.method} ${sy.path})`;
    }
    return null;
  }
  if (!shape.kind) {
    const look = judge({ url, method, body, top, target, event, forceLook: true, ctype, headers });
    return look ? `not a create of a new record or an edit of one this walk created, so it is judged as look only (${look})` : null;
  }
  // publishing or sharing a record publicly: never, unless the owner named that record type (JC_ACT_ALLOW_PUBLISH)
  const publicFlag = publicFlagOf(fields);
  if ((publicFlag || shape.kind === 'publish') && !ALLOW_PUBLISH.some((t) => shape.segs.includes(t))) return `publishing or sharing publicly: never${ALLOW_PUBLISH.length ? '' : ' (the owner can allow a record type with JC_ACT_ALLOW_PUBLISH)'}`;
  const COMMAND_KEY = /^(action|method|op|operation|command|cmd|verb|intent|type|event|do|task|mutation|rpc|fn|call|_?method)$/i;
  const commands = fields.filter(([k]) => COMMAND_KEY.test(k.split('.').pop() ?? k)).map(([, v]) => words(v)).join(' ');
  // short single values are read too (a verb in a value: "delete-post", "cancelSubscription")
  const shortValues = fields.filter(([, v]) => !suOwn(v)).map(([, v]) => v.trim()).filter((v) => v && v.length <= 64 && !/\s/.test(v)).map(words).join(' ');
  // (the driver's own sign-up post: "sign up" and "register" in its address are what it is, not an account change)
  const whereWords = suPass ? words(where).replace(/(^| )(sign ?up|signups?|register|registration|registrations)(?= |$)/gi, ' ') : words(where);
  const allWords = `${whereWords} ${keyWords} ${opName} ${gql} ${commands}`;
  if (DESTROY.test(shortValues)) return 'a delete or archive: never';
  // a write to a record this walk created, under a record type that is not a person (PATCH /hotels/1009/profile,
  // POST /questionnaires/<own>/survey)
  const segsW = u.pathname.split('/').filter(Boolean);
  const lastIdAt = segsW.reduce((m, x, i) => (ID_SEGMENT.test(x) ? i : m), -1);
  // the record written is the last id in the address; it is the walk's own, and its type holds no person or login
  const ownType = lastIdAt > 0 ? segsW[lastIdAt - 1].toLowerCase() : '';
  const ownRecord = lastIdAt > 0 && CREATED.has(segsW[lastIdAt]) && !/^(users?|members?|accounts?|me|people|persons?|profiles?|identities|admins?|staff|employees?|agents?|seats?|guests?|invitations?|invites?|service[-_]?accounts?)$/i.test(ownType);
  // an account-like container: its seats and quantity are what is paid for
  const accountLike = /^(workspaces?|orgs?|organi[sz]ations?|teams?|tenants?|accounts?|subscriptions?|billing)$/i.test(ownType);
  // a payment is said by where it goes or what it is told to do (checkout, billing, subscription, plan endpoints and
  // commands), by payment keys (card, payment, billing, coupon …), or by an amount sent with a currency; never by a word
  // that happens to be a key or a value in the walk's own content (a survey's "order", a trip's "seats")
  const moneyWhere = MONEY.test(`${words(where)} ${opName} ${gql} ${commands}`) || /^(plans?|tiers?|pricing|licen[cs]es?|editions?|seats|subscriptions?)$/i.test(segsW[segsW.length - 1] ?? '');
  const lastKey = (k) => k.split('.').pop() ?? k;
  const seatWords = (k) => /(^| )(seats?|seat count|licen[cs]es?|quantity|qty|products?|max (users?|members?|seats?))( |$)/i.test(words(k).toLowerCase());
  const bareOwnSeats = (k) => /^(seats|quantity)$/i.test(k) && ownRecord && !accountLike;
  const moneyKeys = fields.some(([k]) => !CHECKOUT_TIME_KEY.test(lastKey(k)) && (MONEY_KEY.test(lastKey(k)) || /^(cart|carts|coupon\w*|invoice\w*|charge\w*|refund\w*|checkout\w*|card\w*)$/i.test(lastKey(k)) || (seatWords(lastKey(k)) && !(bareOwnSeats(lastKey(k)) && !k.includes('.')))));
  const amountWithCurrency = fields.some(([k]) => moneyAmountKey(lastKey(k))) && fields.some(([k, v]) => /^currency\w*$/i.test(lastKey(k)) || /^(usd|eur|gbp|chf|jpy|cad|aud)$/i.test(v.trim()));
  // plan, tier, price, sku, licence and edition keys are money on any record; seats and quantity only in a money
  // context, or on an account-like record (a workspace's seats), or anywhere when the record is not the walk's own
  const billingLike = accountLike || (method === 'POST' && /^(workspaces?|orgs?|organi[sz]ations?|teams?|tenants?|accounts?|subscriptions?|billing)$/i.test(segsW[segsW.length - 1] ?? ''));
  const BILLING_OBJ = /^(workspaces?|orgs?|organi[sz]ations?|teams?|tenants?|accounts?|subscriptions?|billing|plans?)$/i;
  const nestedBilling = fields.some(([k]) => k.split('.').slice(0, -1).some((p) => BILLING_OBJ.test(p)) && (/^(package|packages|add_?ons?|member_?limit|\w+_limit|\w+Limit|limit|interval|billing\w*|quota\w*|seats?|quantity|qty|plan|tier|edition)$/i.test(lastKey(k)) || seatWords(lastKey(k))));
  const billingKeys = nestedBilling || billingLike && fields.some(([k]) => /^(package|packages|add_?ons?|member_?limit|\w+_limit|\w+Limit|limit|interval|billing\w*|quota\w*)$/i.test(lastKey(k)));
  const planKeys = billingKeys || fields.some(([k]) => PRICE_KEY.test(lastKey(k)) || (PRICE_KEY_CTX.test(lastKey(k)) && (MONEY_CTX.test(words(where)) || accountLike || (!ownRecord && method !== 'POST'))));
  const moneyValues = /(^| )(checkout|purchase|upgrade|downgrade|subscribe|pay|change plan|select plan)( |$)/i.test(shortValues);
  if (moneyWhere || moneyKeys || amountWithCurrency || planKeys || moneyValues) return 'a payment, order or plan change: never';
  // on the walk's own record, its email and phone fields are the record's, not the test account's (a password or
  // sign-in change stays refused)
  if (ACCOUNT_CHANGE.test(allWords) || ACCOUNT_CHANGE.test(shortValues) || (fields.some(([k, v]) => !suOwn(v) && ACCOUNT_KEY.test(k.split('.').pop() ?? k) && (!ownRecord || k.includes('.') || /^owner/i.test(k.split('.').pop() ?? k)) && /(^| )(me|self|current|profile|account|accounts|users?|user|settings|identity|change|update|edit|e[ -]?mail|password|security|login)( |$)/i.test(words(where) + ' ' + opName + ' ' + gql + ' ' + commands)))) return 'a change of the test account: never';
  if (DESTROY.test(allWords) || fields.some(([k, v]) => (GONE_KEY.test(k.split('.').pop() ?? k) && !/^(false|0|null|)$/i.test(v.trim())) || (STATE_KEY.test(k.split('.').pop() ?? k) && GONE_VALUE.test(v.trim())))) return 'a delete or archive: never';
  // only what this walk created may be changed: every id in the address, and every id the body names
  // (and every id after ";" in the address: some servers read those as parameters)
  const stepIds = u.pathname.split('/').map(cleanSeg).filter((x) => ID_SEGMENT.test(x));
  const pathIds = [...stepIds, ...matrixIds(u.pathname)];
  const bodyIds = fields.filter(([k, v]) => ID_KEY.test(k.split('.').pop() ?? k) && ID_SEGMENT.test(v.trim())).map(([, v]) => v.trim());
  if (method !== 'POST' && !pathIds.length && !bodyIds.length) return 'a change of something this walk did not create: never';
  // a POST that creates a new child in an existing container (POST /workspaces/9/projects): the container's ids are
  // references; never a message, comment, member, share or assistant question about an existing record
  const segs = u.pathname.split('/').filter(Boolean);
  const lastSeg = (segs[segs.length - 1] ?? '').toLowerCase();
  const parentType = (segs[segs.length - 3] ?? '').toLowerCase();
  const parentId = segs[segs.length - 2] ?? '';
  const childCreate = method === 'POST' && !event && !changeCmdOf(fields) && segs.length >= 3 && ID_SEGMENT.test(parentId) && !ID_SEGMENT.test(lastSeg) && /^[a-z][a-z_-]*s$/.test(lastSeg)
    && !/^(users?|members?|accounts?|me|people|persons?|profiles?|identities|organi[sz]ations?|orgs?|teams?|tenants?)$/.test(parentType)
    && !/^(messages|comments|members|invites|invitations|shares|collaborators|participants|notifications|emails|replies|mentions|followers|subscribers|recipients|assignees|reviewers|asks|questions?|answers|chats|conversations|threads|completions|prompts|runs|actions|jobs|tasks|roles|permissions|grants|approvals|publishes|publications|releases|deployments|deploys|locks|unlocks|restores|transfers|closures|cancellations|refunds|payments|charges|orders|subscriptions|sessions|tokens|keys|exports|imports|archives|deletions|removals|moves|copies|clones|merges|shares)$/.test(lastSeg)
    && !ASSISTANT.test(words(u.pathname))
    && (CREATED.has(parentId) || PARENT_TYPES.includes(parentType));
  // the nearest parent decides; whatever sits above it (an existing workspace) is only the address of it
  // an exact create address the owner named in JC_ACT_CREATE (projects/<uuid>/people/journeys): the ids in its steps are the
  // owner's own references, as a parent's are (namedCreateOf compares the whole address, so there are no others)
  const ownerNamedCreate = method === 'POST' && !event && !changeCmdOf(fields) && !!namedCreateOf(u.pathname);
  const parentIds = childCreate || ownerNamedCreate ? stepIds : [];
  // a POST creates: the ids it carries are references (survey_id, session id), unless it is a change command or a
  // mutation that is not a create; then every id it names must be the walk's own
  const changeCmd = /(^| )(update\w*|upsert\w*|save\w*|write\w*|put|edit\w*|set|change\w*|modify|rename|move|assign\w*|publish\w*|close|complete|approve|reject|toggle|patch|replace|merge|transfer|share|invite|mark)( |$)/i.test(commands);
  const opWords = `${opName} ${gql}`;
  const createOp = /(^| )(create|add|new|insert|upload|submit|save|start|track|log|record)( |$)/i.test(opWords) && !/(^| )(update|upsert|save|write|put|edit|set|change|modify|rename|move|assign|publish|close|toggle|patch|replace|merge|transfer)( |$)/i.test(opWords);
  const idsMatter = event || method !== 'POST' || changeCmd || ((gql || opName) && !createOp);
  const segWords = u.pathname.split('/').map((x) => x.toLowerCase());
  const editable = EDIT_EXISTING.length > 0 && EDIT_EXISTING.some((t) => segWords.includes(t));
  // a POST the owner listed as a calculation that only reads (JC_LOOK_ALLOW_POST: /simulate, /optimize): the record it
  // reads is a reference, in act mode too; every payment, delete, account and send check above and below still holds
  const listedRead = method === 'POST' && !changeCmd && listedPath(u.pathname);
  if (!editable && !listedRead && [...pathIds.filter((x) => !parentIds.includes(x)), ...(idsMatter ? bodyIds : [])].some((x) => !CREATED.has(x))) return `a change of something this walk did not create: never${EDIT_EXISTING.length ? '' : ' (the owner can allow record types with JC_EDIT_EXISTING)'}`;
  if (opName && !gql && !/(^| )(create|add|new|save|insert|submit|upload|start)( |$)/i.test(opName) && !bodyIds.length) return 'a stored query we cannot read: not sent';
  // who it reaches: every address, number, picked person and @mention must be a test address
  let decoded = text;
  const jsonBody = /^\s*[[{]/.test(text);
  try {
    decoded = jsonBody ? text : decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    /* not encoded */
  }
  const mentions = (decoded.match(/(^|[\s"'(])@[A-Za-z0-9_][\w.-]*/g) ?? []).map((m) => m.trim().replace(/^["'(]/, '')).filter((m) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.slice(1)));
  // who it reaches: addresses in the raw text and in every parsed value; numbers under any phone-like key (10+ digits)
  const valueText = fields.map(([, v]) => v).join(' ');
  const phoneKey = (k) => /(phone|mobile|cell|sms|whatsapp|number|msisdn|tel)/i.test(lk(k));
  const phoneVals = fields.filter(([k, v]) => phoneKey(k) && v.replace(/\D/g, '').length >= 10).map(([, v]) => v);
  const SEND_KEY = /^(to|cc|bcc|recipients?|contacts?|notify_?emails?|invitees?|invites?|invite_?emails?)$/i;
  // a send key flags only a value that looks like an address: an email, a phone (7+ digits, not a date or an ISO time),
  // or a bare username token; a date, a time or a plain number is data ("to": "2026-12-31" on a report)
  const addressLike = (v0) => {
    const v = v0.trim();
    if (/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/i.test(v) || /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(v) || /^\d{1,2}:\d{2}(:\d{2})?$/.test(v)) return false;
    if (/[^@\s]+@[^@\s]+\.[^@\s]+/.test(v) || /^(tel|sms|callto|whatsapp|mailto):/i.test(v)) return true;
    if (v.replace(/\D/g, '').length >= 7 && /^[+\d\s().-]+$/.test(v)) return true;
    return /^@?[A-Za-z][\w.-]{0,63}$/.test(v) && !/^(true|false|null|none|all|any|today|tomorrow|yesterday|now)$/i.test(v);
  };
  const found = [...(decoded.match(MAIL) ?? []), ...(valueText.match(MAIL) ?? []), ...(decoded.match(PHONE_PLUS) ?? []), ...phoneVals, ...fields.filter(([k, v]) => !suOwn(v) && PERSON_KEY.test(k.split('.').pop() ?? k) && !SEND_KEY.test(lk(k)) && v.trim() !== '' && !/^(true|false|null|me)$/i.test(v.trim()) && !CREATED.has(v.trim()) && (/[^@\s]+@[^@\s]+\.[^@\s]+/.test(v) || v.replace(/\D/g, '').length >= 7 || ID_SEGMENT.test(v.trim()) || /^[0-9a-f]{8,}$/i.test(v.trim()))).map(([, v]) => v)].map(norm);
  const ASSIGN_KEY = /^(assignees?|assignee_?username|assigned_?to|assignee_?id)$/i;
  // an assign or send key's value, a scalar or every leaf of an object or list under it (assignee: {username: "bob"})
  const okAssign = (v) => !v.trim() || /^(null|false|0|me)$/i.test(v.trim()) || CREATED.has(v.trim()) || TEST.has(norm(v));
  const okSendPart = (p) => !p || /^(null|false|0)$/i.test(p) || TEST.has(norm(p)) || (/^\d+$/.test(p) ? CREATED.has(p) : !addressLike(p));
  // a value is split on ; , and spaces (a list of people in one field); a number is a person id, so it must be the walk's own
  const okSend = (v) => TEST.has(norm(v)) || v.split(/[;,\s]+/).map((x) => x.trim()).every((p) => DATE_LIKE(p) || /^\d{1,2}:\d{2}(:\d{2})?$/.test(p) || okSendPart(p));
  const under = (re) => fields.filter(([k]) => k.split('.').some((p) => re.test(p)));
  // a send outside the product: a webhook, a callback, a notify or hook address, a chat channel
  const outbound = (k) => {
    const l = lk(k);
    const ws = stepWords(l).map((w) => w.toLowerCase());
    return /^(webhooks?|callbacks?)/i.test(l) || /^(slack|discord|mattermost|telegram)/i.test(l) || /^(ms_?)?teams_?(channel|webhook|url|hook)/i.test(l) || (ws.some((w) => /^(url|uri|endpoint)$/.test(w)) && ws.some((w) => /^(notify|notification|notifications|hook|hooks|webhook|callback|callbacks)$/.test(w)));
  };
  const offCopyUrl = (k, v) => {
    const t = v.trim();
    if (!/^https?:\/\/\S+$/i.test(t)) return false;
    let h;
    try {
      h = new URL(t);
    } catch {
      return false;
    }
    if (h.origin === u.origin || ACT.has(h.origin)) return false;
    // G13: a URL in any other key is data the product stores, not an address it will call
    const DEST_WORD = /^(webhooks?|callbacks?|hooks?|notify|notifications?|pings?|endpoints?|targets?|redirects?|redirect|return|next|continue|goto|back|success|cancel|integrations?|channels?)$/i;
    if (!normKey(k).split('.').some((part) => stepWords(part).some((w) => DEST_WORD.test(w)))) return false;
    const ws = stepWords(lk(k)).map((w) => w.toLowerCase());
    if (/^(website|homepage|image|avatar|logo|photo|picture|icon)$/.test(ws[ws.length - 1] ?? '')) return false;
    // a create the owner named whole reads the address it is given (JC_ACT_CREATE=hotels/new-from-url)
    if (namedCreate && /^(url|source_?url|link)$/i.test(lk(k))) return false;
    return true;
  };
  const namedCreate = method === 'POST' && !!namedCreateOf(u.pathname);
  if (fields.some(([k, v]) => offCopyUrl(k, v))) return 'a send outside the product (an address on another host): never in act mode';
  if (fields.some(([k, v]) => (/(integration|routing_?key|service_?key|pagerduty|opsgenie)/i.test(lk(k)) || (/^channels?$/i.test(lk(k)) && /(slack|discord|teams)/i.test(v))) && v.trim() && !/^(null|false|0)$/i.test(v.trim()))) return 'a send outside the product (an integration or a chat channel): never in act mode';
  if (fields.some(([k, v]) => outbound(k) && v.trim() && !/^(null|false|0)$/i.test(v.trim()))) return 'a send outside the product (a webhook, a callback or a chat channel): never in act mode';
  if (under(SEND_KEY).some(([, v]) => !okSend(v))) return `a send or share to someone who is not a test address: not sent${TEST.list.size ? '' : ' (no test addresses: set JC_TEST_ADDRESSES)'}`;
  if (under(ASSIGN_KEY).some(([, v]) => !okAssign(v))) return `an assignment to someone who is not a test address: not sent${TEST.list.size ? '' : ' (no test addresses: set JC_TEST_ADDRESSES)'}`;
  if (mentions.length || found.some((a) => !TEST.has(a))) return `a send or share to someone who is not a test address: not sent${TEST.list.size ? '' : ' (no test addresses: set JC_TEST_ADDRESSES)'}`;
  // a calculation the owner listed is a send only by its address or a command (its "shares" are market shares)
  const sendish = (SENDS.test(listedRead ? `${words(where)} ${opName} ${gql} ${commands}` : allWords) || /(^| )(members?|collaborators?|team|teams|transfer|owners?|invites?)( |$)/i.test(words(where))) && !assistantPath(words(where));
  if (sendish && NO_SEND) return 'a send: no test addresses, or the product may send real mail';
  if (sendish && !found.length && !recipientsAllBlank(fields, text)) return 'a send whose recipients we cannot see: not sent';
  return null;
}

/**
 * The act-mode allow shapes (default deny):
 * - EDIT: PATCH or PUT to exactly /<collection>/<OWN> (the own id is the last step, after .ext and ;params are cut;
 *   no other id in the query; no step after it; every id in the address and every id-like value in the body is own);
 * - CREATE: POST to a collection whose last step is a noun, not a verb, with no id in the query and no record id in the
 *   body (id, uuid, <noun>Id) unless it is the walk's own; the nearest record above it is own or an allowed parent type;
 * - GraphQL: every root field a create or add with no id that is not own, or a save, upsert, update or set with every id own;
 * - never a people or access type (invitations, staff, agents, guests, members, users, roles, permissions, access).
 * Returns { kind, segs } for a shape, { refuse } for a refusal, or {} for "judge it as look mode".
 */
const FORBIDDEN_TYPE = /^(invitations?|invites?|staff|staffs|agents?|guests?|members?|memberships?|users?|roles?|permissions?|access|accesses|collaborators?|teammates?|admins?|owners?|seats?|keys?|apikeys?|tokens?|credentials?|assignments?|integrations?|webhooks?|scopes?)$/i;
const VERB_WORD = /^(update|updates|edit|save|set|patch|put|upsert|replace|modify|change|rename|move|merge|claim|join|accept|decline|approve|reject|next|find|get|fetch|list|filter|search|query|load|read|run|execute|exec|apply|applied|commit|confirm|submit|publish|unpublish|share|send|invite|copy|duplicate|clone|import|export|sync|reset|restore|archive|delete|remove|start|stop|cancel|close|open|lock|unlock|assign|transfer|toggle|enable|disable|activate|deactivate|complete|finish|mark|vote|like|follow|unfollow|subscribe|checkout|pay|purchase|upgrade|downgrade|simulate|optimize|calculate|compute|generate|refresh|retry|resend|notify|trigger|perform|process|login|logout|signin|signout|register|attach|detach|link|unlink|grant|revoke|redeem|or)$/i;
const stepWords = (x) => String(x).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s._:-]+/).filter(Boolean);
const cleanSeg = (x) => {
  let t = x;
  try {
    t = decodeURIComponent(x);
  } catch {
    t = x;
  }
  return t.replace(/;.*$/, '').replace(/\.[A-Za-z0-9]{1,6}$/, '');
};
/**
 * A GraphQL lexer (the spec's lexical grammar): names, punctuators, numbers, strings and block strings; whitespace,
 * commas and comments are ignored tokens outside strings. Returns the tokens, or { error }.
 */
function gqlLex(src) {
  const t = String(src ?? '');
  const out = [];
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === '﻿' || c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === ',') {
      i++;
      continue;
    }
    if (c === '#') {
      while (i < t.length && t[i] !== '\n' && t[i] !== '\r') i++;
      continue;
    }
    if (t.startsWith('"""', i)) {
      let j = i + 3;
      let v = '';
      for (;;) {
        if (j >= t.length) return { error: 'an unterminated block string' };
        if (t.startsWith('\\"""', j)) {
          v += '"""';
          j += 4;
        } else if (t.startsWith('"""', j)) break;
        else v += t[j++];
      }
      out.push({ t: 'str', v, block: true });
      i = j + 3;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let v = '';
      for (;;) {
        if (j >= t.length || t[j] === '\n' || t[j] === '\r') return { error: 'an unterminated string' };
        if (t[j] === '"') break;
        if (t[j] === '\\') {
          const e = t[j + 1];
          if (e === 'u') {
            const h = /^[0-9a-fA-F]{4}/.exec(t.slice(j + 2));
            if (!h) return { error: 'a bad escape' };
            v += String.fromCharCode(parseInt(h[0], 16));
            j += 6;
          } else {
            const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
            if (!(e in map)) return { error: 'a bad escape' };
            v += map[e];
            j += 2;
          }
        } else v += t[j++];
      }
      out.push({ t: 'str', v });
      i = j + 1;
      continue;
    }
    if (t.startsWith('...', i)) {
      out.push({ t: 'p', v: '...' });
      i += 3;
      continue;
    }
    if ('!$&()[]{}:=@|'.includes(c)) {
      out.push({ t: 'p', v: c });
      i++;
      continue;
    }
    const num = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?(?![\w.])/.exec(t.slice(i));
    if (num && /[-\d]/.test(c)) {
      out.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    const nm = /^[_A-Za-z][_0-9A-Za-z]*/.exec(t.slice(i));
    if (nm) {
      out.push({ t: 'name', v: nm[0] });
      i += nm[0].length;
      continue;
    }
    return { error: `a character GraphQL does not have (${JSON.stringify(c)})` };
  }
  return { tokens: out };
}
/** The words of a GraphQL document outside the selection sets of its root fields, or null when it cannot be read. */
function gqlChangeWords(q) {
  if (!String(q ?? '').trim()) return null;
  const l = gqlLex(q);
  if (l.error) return null;
  const out = [];
  let brace = 0;
  for (const x of l.tokens) {
    if (x.t === 'p' && x.v === '{') brace++;
    else if (x.t === 'p' && x.v === '}') brace--;
    else if (brace <= 1 && (x.t === 'name' || x.t === 'str')) out.push(x.v);
  }
  return words(out.join(' '));
}
/** Whether a query text is GraphQL (its first token is mutation, subscription, query or a selection's brace). */
function gqlStarts(q) {
  const l = gqlLex(q);
  const f = l.tokens?.[0];
  return !!f && ((f.t === 'name' && /^(mutation|subscription|query)$/.test(f.v)) || (f.t === 'p' && f.v === '{'));
}
/**
 * GraphQL in act mode. Only a JSON POST body (an object, or a batch of objects) with query, and optionally variables (an
 * object), operationName and extensions. The query is read token by token: a mutation's root fields must be create<Coll>
 * or add<Coll> in a named collection; their arguments hold only scalars, enums and $variables (an object or list literal
 * is refused: gql_inline_input); structured input comes in variables, where the JSON tree checks run. Returns a shape, a
 * refusal, or null when the request is not GraphQL.
 */
function gqlAct(u, text, fields, persisted, own, ids, inCreate) {
  const segs = u.pathname.split('/').filter(Boolean);
  const isPath = /graphql$/i.test(segs[segs.length - 1] ?? '') || segs.some((x) => /^gql$/i.test(x));
  let j = null;
  try {
    j = JSON.parse(String(text ?? ''));
  } catch {
    j = null;
  }
  const items = Array.isArray(j) ? j : j && typeof j === 'object' ? [j] : null;
  const formQuery = !items && fields.some(([k, v]) => /^query$/i.test(k) && gqlStarts(v));
  const jsonQuery = !!items && items.some((x) => x && typeof x === 'object' && typeof x.query === 'string' && gqlStarts(x.query));
  const addrGql = ['query', 'variables', 'operationName', 'extensions'].some((k) => u.searchParams.has(k));
  if (!(isPath || formQuery || jsonQuery || persisted || (addrGql && (isPath || jsonQuery)))) return null;
  const lower = segs.map((x) => x.toLowerCase());
  const refuse = (why) => ({ refuse: why });
  if (addrGql) return refuse('GraphQL parameters in the address of a write: never sent in act mode');
  if (persisted) return refuse('a GraphQL request with no readable query: never sent in act mode');
  if (!items) return refuse('a GraphQL request that is not a JSON body (form or multipart): never sent in act mode');
  const shapes = [];
  const synth = [];
  for (const it of items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return refuse('a GraphQL batch item that is not an object: never sent in act mode');
    if (Object.keys(it).some((k) => !['query', 'variables', 'operationName', 'extensions'].includes(k))) return refuse('a GraphQL body with fields we do not read: never sent in act mode');
    if (typeof it.query !== 'string' || !it.query.trim()) return refuse('a GraphQL request with no readable query: never sent in act mode');
    if (it.variables !== undefined && it.variables !== null && (typeof it.variables !== 'object' || Array.isArray(it.variables))) return refuse('GraphQL variables that are not an object: never sent in act mode');
    if (it.extensions !== undefined && it.extensions !== null && (typeof it.extensions !== 'object' || Array.isArray(it.extensions))) return refuse('GraphQL extensions that are not an object: never sent in act mode');
    const r = gqlActOne(it.query, it.variables ?? {}, u, own, inCreate);
    if (r.refuse) return r;
    shapes.push(r.kind ?? null);
    if (r.synth) synth.push(...r.synth);
  }
  if (shapes.some((x) => x === null)) return {}; // a mutation that is not a create or own edit in a named collection: judged as look only
  // each root field becomes a REST body, judged by exactly the checks a REST write to that address gets (judge)
  if (shapes.includes('gql-create')) return { kind: 'gql-create', segs: lower, synth };
  return shapes.includes('gql-edit') ? { kind: 'gql-edit', segs: lower, synth } : {};
}
function gqlActOne(query, variables, u, own, inCreate) {
  const lx = gqlLex(query);
  if (lx.error) return { refuse: `a GraphQL query we cannot read (${lx.error}): never sent in act mode` };
  const tk = lx.tokens;
  if (tk.length > MAX_NODES) return { refuse: 'a GraphQL request larger than we read: never in act mode (fail closed)' };
  {
    let depth = 0;
    for (const x of tk) {
      if (x.t === 'p' && '{[('.includes(x.v)) depth++;
      else if (x.t === 'p' && '}])'.includes(x.v)) depth--;
      if (depth > MAX_DEPTH) return { refuse: 'a GraphQL request nested deeper than we read: never in act mode (fail closed)' };
    }
  }
  if (tk.some((x) => x.t === 'str' && x.block)) return { refuse: 'a GraphQL block string: never sent in act mode' };
  const unreadable = { refuse: 'a GraphQL query we cannot read: never sent in act mode' };
  const skipGroup = (k, open, close) => {
    let d = 0;
    for (; k < tk.length; k++) {
      if (tk[k].t === 'p' && tk[k].v === open) d++;
      else if (tk[k].t === 'p' && tk[k].v === close) {
        d--;
        if (d === 0) return k + 1;
      }
    }
    return -1;
  };
  // operations: (mutation|subscription|query) name? vars? directives? { … } | { … }; fragment definitions anywhere
  const ops = [];
  let i = 0;
  while (i < tk.length) {
    const x = tk[i];
    if (x.t === 'p' && x.v === '{') {
      const e = skipGroup(i, '{', '}');
      if (e < 0) return unreadable;
      ops.push({ type: 'query', sel: [i, e] });
      i = e;
    } else if (x.t === 'name' && /^(mutation|subscription|query|fragment)$/.test(x.v)) {
      const type = x.v;
      let k = i + 1;
      let varDefs = null;
      while (k < tk.length && !(tk[k].t === 'p' && tk[k].v === '{')) {
        if (tk[k].t === 'p' && tk[k].v === '(') {
          const e = skipGroup(k, '(', ')');
          if (e < 0) return unreadable;
          if (!varDefs) varDefs = [k + 1, e - 1];
          k = e;
        } else k++;
      }
      if (k >= tk.length) return unreadable;
      const e = skipGroup(k, '{', '}');
      if (e < 0) return unreadable;
      ops.push({ type, sel: [k, e], varDefs });
      i = e;
    } else return unreadable;
  }
  const muts = ops.filter((o) => o.type === 'mutation' || o.type === 'subscription');
  if (!muts.length) return {}; // a read
  const scalarOf = (x) => (x.t === 'num' ? Number(x.v) : x.t === 'str' ? x.v : x.v === 'true' ? true : x.v === 'false' ? false : x.v === 'null' ? null : x.v);
  const synth = [];
  let allowed = true;
  for (const op of muts) {
    // variable definitions: $name: Type (= default)?; an object or list default is refused
    const defs = new Map();
    if (op.varDefs) {
      let k = op.varDefs[0];
      while (k < op.varDefs[1]) {
        if (!(tk[k].t === 'p' && tk[k].v === '$' && tk[k + 1]?.t === 'name' && tk[k + 2]?.t === 'p' && tk[k + 2].v === ':')) return unreadable;
        const name = tk[k + 1].v;
        k += 3;
        let list = false;
        let base = '';
        while (k < op.varDefs[1] && !(tk[k].t === 'p' && (tk[k].v === '=' || tk[k].v === '$' || tk[k].v === '@'))) {
          if (tk[k].t === 'p' && tk[k].v === '[') list = true;
          if (tk[k].t === 'name' && !base) base = tk[k].v;
          k++;
        }
        let def;
        let hasDef = false;
        if (tk[k]?.t === 'p' && tk[k].v === '=') {
          const d = tk[k + 1];
          if (!d || (d.t === 'p' && '{['.includes(d.v))) return { refuse: 'gql_inline_input: an object or list default in a GraphQL mutation: never sent in act mode (send it in variables)' };
          def = scalarOf(d);
          hasDef = true;
          k += 2;
        }
        while (tk[k]?.t === 'p' && tk[k].v === '@') {
          k += 2;
          if (tk[k]?.t === 'p' && tk[k].v === '(') k = skipGroup(k, '(', ')');
        }
        defs.set(name, { list, base, def, hasDef });
      }
    }
    const value = (name) => {
      const d = defs.get(name);
      if (!d) return { bad: `a GraphQL variable used but not declared ($${name})` };
      const has = variables && Object.prototype.hasOwnProperty.call(variables, name);
      const v = has ? variables[name] : d.hasDef ? d.def : undefined;
      // a type mismatch the tokens make plain: a scalar type given an object or a list, a list type given a single value
      if (v !== undefined && v !== null) {
        if (/^(Int|Float|String|Boolean|ID)$/.test(d.base) && !d.list && typeof v === 'object') return { bad: `a GraphQL variable whose value does not fit its type ($${name})` };
        if (d.list && !Array.isArray(v)) return { bad: `a GraphQL variable whose value does not fit its type ($${name})` };
      }
      return { v, absent: v === undefined };
    };
    // the root fields: alias? name args? directives? selection?
    let k = op.sel[0] + 1;
    const end = op.sel[1] - 1;
    while (k < end) {
      const x = tk[k];
      if (x.t === 'p' && x.v === '...') return { refuse: 'a fragment at the root of a GraphQL mutation: never sent in act mode' };
      if (x.t !== 'name') return unreadable;
      let root = x.v;
      k++;
      if (tk[k]?.t === 'p' && tk[k].v === ':' && tk[k + 1]?.t === 'name') {
        root = tk[k + 1].v;
        k += 2;
      }
      const args = {};
      const groups = [];
      if (tk[k]?.t === 'p' && tk[k].v === '(') {
        const e = skipGroup(k, '(', ')');
        if (e < 0) return unreadable;
        groups.push([k + 1, e - 1, true]);
        k = e;
      }
      while (tk[k]?.t === 'p' && tk[k].v === '@') {
        k += 2;
        if (tk[k]?.t === 'p' && tk[k].v === '(') {
          const e = skipGroup(k, '(', ')');
          if (e < 0) return unreadable;
          groups.push([k + 1, e - 1, false]);
          k = e;
        }
      }
      for (const [a0, a1, isArgs] of groups) {
        let m = a0;
        while (m < a1) {
          const key = tk[m];
          if (key?.t !== 'name' || tk[m + 1]?.t !== 'p' || tk[m + 1].v !== ':' || !tk[m + 2]) return unreadable;
          const val = tk[m + 2];
          if (val.t === 'p' && '{['.includes(val.v)) return { refuse: 'gql_inline_input: an object or list literal in a GraphQL mutation: never sent in act mode (send it in variables)' };
          if (PROTO_KEY.test(key.v)) return { refuse: 'a body with a __proto__, constructor or prototype key: never in act mode' };
          let v;
          let absent = false;
          if (val.t === 'p' && val.v === '$' && tk[m + 3]?.t === 'name') {
            const r = value(tk[m + 3].v);
            if (r.bad) return { refuse: `${r.bad}: never sent in act mode` };
            v = r.v;
            absent = r.absent;
            m += 4;
          } else if (val.t === 'str' || val.t === 'num' || val.t === 'name') {
            v = scalarOf(val);
            m += 3;
          } else return unreadable;
          // an upsert argument is refused whatever the body says (false, 0 and null aside)
          if (/^(upsert|on_?conflict|onConflict|update_?columns|updateColumns)$/i.test(key.v) && !(v === undefined || v === null || v === false || v === 0)) return { refuse: 'an upsert (it can overwrite an existing record): never in act mode' };
          if (isArgs && !absent) args[key.v] = v;
        }
      }
      if (tk[k]?.t === 'p' && tk[k].v === '{') k = skipGroup(k, '{', '}'); // the selection set is not read
      if (stepWords(root).some((w) => FORBIDDEN_TYPE.test(w))) return { refuse: 'people and access are never written in act mode' };
      // the root name: a create or an edit in a named collection
      const cm = /^(?:create|add)([A-Z]\w*)$/.exec(root) ?? /^(?:create|add|insert)_(\w+?)(?:_one)?$/.exec(root);
      if (/^(update|edit|delete)\w*Many/i.test(root) || (/^update_\w+$/.test(root) && !/_by_pk$/.test(root))) return { refuse: 'a GraphQL edit of many records: never in act mode' };
      const em = /^(?:update|edit)([A-Z]\w*?)(?:ById)?$/.exec(root) ?? /^([a-z]\w*?)Update$/.exec(root) ?? /^update_(\w+?)_by_pk$/.exec(root);
      if (em && singular(em[1].toLowerCase()) !== em[1].toLowerCase() && /s$/i.test(em[1])) return { refuse: 'a GraphQL edit of many records: never in act mode' };
      delete args.clientMutationId;
      const collName = (cm ?? em)?.[1]?.toLowerCase() ?? '';
      const entry = collName && ACT_CREATE.find((c) => collKey(c.split('/')[0]) === collKey(collName));
      if (!entry || !inCreate(collName)) {
        allowed = false;
        continue;
      }
      const unwrap = (o0) => {
        // clientMutationId (Relay, PostGraphile) is free text: ignored
        const o = { ...o0 };
        delete o.clientMutationId;
        for (const w of ['input', 'data', 'object', 'patch']) if (o[w] && typeof o[w] === 'object' && !Array.isArray(o[w]) && 'clientMutationId' in o[w]) o[w] = Object.fromEntries(Object.entries(o[w]).filter(([x]) => x !== 'clientMutationId'));
        const ks = Object.keys(o);
        return ks.length === 1 && /^(input|data|object|_set|set|patch|changes)$/.test(ks[0]) && o[ks[0]] && typeof o[ks[0]] === 'object' && !Array.isArray(o[ks[0]]) ? o[ks[0]] : o;
      };
      if (cm) {
        if (/^insert_/.test(root) && !/_one$/.test(root) && Array.isArray(args.objects) && Object.keys(args).length === 1) {
          for (const o of args.objects) synth.push({ root, method: 'POST', path: `/${entry}`, body: o && typeof o === 'object' ? o : { value: o } });
        } else synth.push({ root, method: 'POST', path: `/${entry}`, body: unwrap(args) });
      } else {
        // an edit: one id argument (id, <x>Id, <x>_id, pk_columns.id or where.id, alone), and no other filter
        const sing = singular(collName);
        // Relay and Shopify: input: { id, … }
        if (args.input && typeof args.input === 'object' && !Array.isArray(args.input) && args.input.id !== undefined && args.id === undefined) {
          const { id: rid, clientMutationId: _c, ...restIn } = args.input;
          delete args.input;
          args.id = rid;
          Object.assign(args, restIn);
        }
        const idKeys = ['id', `${sing}Id`, `${sing}_id`, 'pk_columns', 'where'].filter((x) => args[x] !== undefined);
        const selectorArg = Object.keys(args).find((x) => !idKeys.includes(x) && (/^(filter|where|match|condition|all|iid|number|key|slug|identifier|node_?id|nodeId|gid|global_?id|globalId)$/i.test(x) || /(Key|Slug|_key|_slug)$/.test(x)));
        if (selectorArg) return { refuse: `a GraphQL edit with another selector (${selectorArg}): never in act mode` };
        if (idKeys.length !== 1) return { refuse: 'a GraphQL edit that does not name exactly one record by its id: never in act mode' };
        let id = args[idKeys[0]];
        if (idKeys[0] === 'pk_columns' || idKeys[0] === 'where') {
          const o = id;
          if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).length !== 1 || o.id === undefined) return { refuse: 'a GraphQL edit with a filter other than one id: never in act mode' };
          id = o.id && typeof o.id === 'object' && Object.keys(o.id).length === 1 && o.id._eq !== undefined ? o.id._eq : o.id;
        }
        if (typeof id !== 'string' && typeof id !== 'number') return { refuse: 'a GraphQL edit with no id we can read: never in act mode' };
        const rest = { ...args };
        delete rest[idKeys[0]];
        synth.push({ root, method: 'PATCH', path: `/${entry}/${encodeURIComponent(String(id))}`, body: unwrap(rest) });
      }
    }
  }
  if (!allowed) return { kind: null };
  return { kind: synth.some((x) => x.method === 'POST') ? 'gql-create' : 'gql-edit', synth };
}
/** The parsed tree of a body: JSON as it is; a form or multipart body rebuilt from its key paths (a.b.0.c). */
function bodyTree(text, fields) {
  const t = String(text ?? '').trim();
  if (/^[[{]/.test(t)) {
    try {
      return JSON.parse(t);
    } catch {
      /* not JSON: rebuilt from the fields */
    }
  }
  const root = Object.create(null);
  for (const [k, v] of fields) {
    const parts = String(k).split('.').filter((x) => x !== '');
    if (!parts.length) continue;
    if (parts.some((x) => PROTO_KEY.test(x)) || parts.length > MAX_DEPTH) return null;
    let o = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (o[p] === undefined || o[p] === null || typeof o[p] !== 'object') o[p] = Object.create(null);
      o = Array.isArray(o[p]) ? (o[p][o[p].length - 1] && typeof o[p][o[p].length - 1] === 'object' ? o[p][o[p].length - 1] : o[p]) : o[p];
    }
    const last = parts[parts.length - 1];
    if (o[last] === undefined) o[last] = v;
    else o[last] = Array.isArray(o[last]) ? [...o[last], v] : [o[last], v];
  }
  return root;
}
/** Nested keys never sent below the top level (case, snake and camel alike: update_many = updateMany = UpdateMany). */
const NESTED_WORDS = new Set(['update', 'updatemany', 'updateall', 'upsert', 'delete', 'deletemany', 'deleteall', 'disconnect', 'set', 'connectorcreate', 'destroy', 'destroyall']);
const nestedWord = (k) => String(k).replace(/[_\s-]/g, '').toLowerCase();
const NESTED_ALWAYS = { test: (k) => NESTED_WORDS.has(nestedWord(k)) };
const PLAIN_ATTRIBUTES = /^(custom|extra|meta)_?attributes$/i;
/** Why a nested write is refused in act mode, or null. */
function nestedWriteRefusal(text, fields, method, own) {
  const tree = bodyTree(text, fields);
  if (tree === null) return 'a body nested deeper than we read, or with a prototype key: never in act mode';
  const edit = method === 'PATCH' || method === 'PUT';
  let nodes = 0;
  const ownId = (o) => o && typeof o === 'object' && !Array.isArray(o) && ['id', '_id', 'pk', 'uuid'].some((k) => o[k] !== undefined);
  const idOf = (o) => String(o.id ?? o._id ?? o.pk ?? o.uuid).trim();
  const isEntry = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const attributes = (k, v) => {
    // only an object or an array of objects is a nested write; anything else is plain data
    if (!v || typeof v !== 'object') return null;
    const indexed = Array.isArray(v) ? v : Object.keys(v).length && Object.keys(v).every((x) => /^\d+$/.test(x)) ? Object.values(v) : null;
    const entries = indexed ?? [v];
    for (const e of entries) {
      if (!isEntry(e)) continue;
      if (Object.keys(e).some((x) => nestedWord(x) === 'destroy' && !/^(false|0|null|)$/i.test(String(e[x]).trim()))) return `a nested delete (${k}): never in act mode`;
      if (ownId(e)) {
        const ac = collOfKey(`${k.replace(/_?attributes$/i, '')}_id`);
        if (!(ac ? ownIn(ac, idOf(e)) : own(idOf(e)))) return `a nested write to a record this walk did not create (${k}): never`;
      } else if (!indexed && edit) return `a nested replace of a related record (${k} with no id, on an edit): never in act mode`;
    }
    return null;
  };
  const walk = (o, depth, parentKey = '') => {
    if (!o || typeof o !== 'object') return null;
    nodes += 1;
    if (depth > MAX_DEPTH || nodes > MAX_NODES) return 'a body nested deeper or larger than we read: never in act mode (fail closed)';
    if (Array.isArray(o)) {
      for (const x of o) {
        const r = walk(x, depth + 1, parentKey);
        if (r) return r;
      }
      return null;
    }
    for (const [k, v] of Object.entries(o)) {
      if (PROTO_KEY.test(k)) return 'a body with a __proto__, constructor or prototype key: never in act mode';
      if (/^on_?conflict$/i.test(k)) return 'an upsert (on_conflict): never in act mode';
      if (/^upsert$/i.test(k) && !(v === null || v === false || v === 0 || /^(false|0|null|)$/i.test(typeof v === 'string' ? v.trim() : 'x'))) return 'an upsert: never in act mode';
      if (depth >= 1 && NESTED_ALWAYS.test(k)) {
        // false, 0 and null are nothing; a destroy is refused for any other value; a plain string under the other keys
        // is data ("update": "status update")
        const nothing = v === null || v === false || v === 0 || /^(false|0|null)$/i.test(typeof v === 'string' ? v.trim() : '');
        const data = typeof v === 'string' && !/^(true|1)$/i.test(v.trim()) && !/destroy/.test(nestedWord(k));
        if (!nothing && !data) return `a nested ${k}: never in act mode`;
      }
      if (depth >= 1 && /^(create|createmany)$/i.test(nestedWord(k)) && parentKey && !ACT_CREATE.some((c) => singular(c.split('/')[0].toLowerCase()) === singular(String(parentKey).toLowerCase()))) return `a nested create in ${parentKey}, a collection the run does not name: never in act mode`;
      if (depth >= 1 && k === 'data' && parentKey && v && typeof v === 'object') {
        const entries = Array.isArray(v) ? v : [v];
        const creates = entries.some((e) => e && typeof e === 'object' && Object.keys(e).some((x) => !['id', 'type', 'key', 'slug'].includes(x)));
        if (creates && !ACT_CREATE.some((c) => singular(c.split('/')[0].toLowerCase()) === singular(String(parentKey).toLowerCase()))) return `a nested create in ${parentKey}, a collection the run does not name: never in act mode`;
      }
      if (depth >= 1 && /^connect$/i.test(k)) {
        const sels = Array.isArray(v) ? v : [v];
        const cc = parentKey ? collOfKey(parentKey) : '';
        const plain = sels.length > 0 && sels.every((x) => isEntry(x) && Object.keys(x).length === 1 && ['id', '_id', 'pk', 'uuid'].includes(Object.keys(x)[0]) && (typeof x[Object.keys(x)[0]] === 'string' || typeof x[Object.keys(x)[0]] === 'number') && (cc ? ownIn(cc, String(x[Object.keys(x)[0]]).trim()) : own(String(x[Object.keys(x)[0]]).trim())));
        if (!plain) return 'a nested connect that is not a plain id of the walk: never in act mode';
        continue;
      }
      if (/_attributes$|Attributes$/.test(k) && !PLAIN_ATTRIBUTES.test(k)) {
        const r = attributes(k, v);
        if (r) return r;
      }
      const r = walk(v, depth + 1, k);
      if (r) return r;
    }
    return null;
  };
  return walk(tree, 0);
}
function actShape(u, method, fields, gqlText, mutation, event, text = '', bodyProblem = null, headers = {}) {
  // an upsert can overwrite an existing record (PostgREST on_conflict, a Prefer resolution header): never
  if ([...u.searchParams.keys()].some((k) => /^(on_?conflict|onconflict|upsert|merge)$/i.test(k))) return { refuse: 'an upsert (it can overwrite an existing record): never in act mode' };
  if (/resolution\s*=/i.test(String(headers.prefer ?? ''))) return { refuse: 'an upsert (it can overwrite an existing record): never in act mode' };
  // a method override in the query (Firebase, Rails, Laravel): never in act mode
  if ([...u.searchParams.keys()].some((k) => /override|method/i.test(k))) return { refuse: 'a method override in the address: never in act mode' };
  if (event) return {}; // a live-connection message is never one of the shapes
  const segs = u.pathname.split('/').filter(Boolean).map(cleanSeg);
  const lower = segs.map((x) => x.toLowerCase());
  const own = (x) => CREATED.has(String(x));
  const sing = (x) => singular(String(x));
  const inCreate = (c) => ACT_CREATE.some((x) => sing(x) === sing(c) || collKey(x.split('/')[0]) === collKey(c));
  // people and access: any word of any step
  // (the driver's own sign-up post may end in users, accounts or registrations, with no id and no other people word)
  const signupStep = suJudging && /^(users|accounts|registrations)$/.test(lower[lower.length - 1] ?? '') && !segs.some((x) => ID_SEGMENT.test(x)) && lower.slice(0, -1).every((x) => !stepWords(x).some((w) => FORBIDDEN_TYPE.test(w)));
  // (the coordinator's ruling of 12 Dec: a step "app" or "/app/" is a product's own prefix, not people and access; only an
  // app's installation or authorisation is: /apps/install, /apps/42/authorize, /app/oauth/connect)
  const appInstall = lower.some((x) => /^apps?$/.test(x)) && lower.some((x) => stepWords(x).some((w) => /^(install\w*|authori[sz]\w*|oauth\w*|connect\w*|grants?)$/i.test(w)));
  if (appInstall) return { refuse: 'installing or authorising an app is people and access: never written in act mode' };
  if (!signupStep && lower.some((x) => stepWords(x).some((w) => FORBIDDEN_TYPE.test(w)))) return { refuse: 'people and access (invitations, staff, members, users, roles, permissions, keys, tokens, integrations) are never written in act mode' };
  // nested writes (the ruling of 6 Dec, default-deny, read on the parsed tree): below the top level, update, upsert,
  // delete, disconnect, set, connectOrCreate and destroy are never sent; create and createMany are new records; connect
  // only with plain own ids; Rails and Laravel *_attributes only as nested creates or edits of the walk's own records
  if (bodyProblem) return { refuse: `${bodyProblem}: never sent in act mode` };
  const gqlBody = (() => {
    try {
      const j0 = JSON.parse(String(text ?? ''));
      return (Array.isArray(j0) ? j0 : [j0]).some((x) => x && typeof x === 'object' && typeof x.query === 'string' && gqlStarts(x.query));
    } catch {
      return false;
    }
  })();
  if (!gqlBody) {
    const why = nestedWriteRefusal(text, fields, method, own);
    if (why) return { refuse: why };
  }
  // (the driver's own sign-up post may carry a role it typed itself: "I am a hotel / an agent")
  const typedRole = (k, v) => suJudging && /^role$/i.test(lk(k)) && !!SU?.typed.has(String(v ?? '').trim());
  if (fields.some(([k, v]) => !typedRole(k, v) && (/^(roles?|permissions?|scopes?|access_?level|is_?admin|admin)$/i.test(lk(k)) || stepWords(lk(k)).some((w) => /^(roles?|permissions?)$/i.test(w))))) return { refuse: 'a role, permission or scope: never written in act mode' };
  // a body we cannot read is never sent in act mode
  if (bodyProblem) return { refuse: `${bodyProblem}: never sent in act mode` };
  // an encoded slash or backslash, or an empty step, in the address: never in act mode (it can pass for another address)
  if (/%2f|%5c/i.test(u.pathname) || /\/\//.test(u.pathname)) return { refuse: 'an address with an encoded slash or an empty step: never written in act mode' };
  const readable = (() => {
    const t = String(text ?? '').trim();
    if (!t || fields.length) return true;
    try {
      JSON.parse(t); // valid JSON with no fields ({}, [], a bare value) is read
      return true;
    } catch {
      return false;
    }
  })();
  if (!readable) return { refuse: 'a body we cannot read: never sent in act mode' };
  // every id in the body and the query, at any depth and under any key
  const ids = idsOf(text, u, fields);
  // GraphQL: readable text only; every root a create or add in a named collection; every id the walk's own
  const persisted = fields.some(([k]) => /^(persistedquery|sha256hash|doc_?id|documentid|queryid)$/i.test(lk(k)));
  // GraphQL in act mode (the ruling of 6 Dec): one shape only, read with a real lexer, structured input only in variables
  {
    const g = gqlAct(u, text, fields, persisted, own, ids, inCreate);
    if (g) return g;
  }
  // the address: (prefix)* <coll> (/<OWN>/<coll>)* [/<OWN>], every <coll> named in JC_ACT_CREATE
  let k0 = 0;
  for (const b of BASE_PATH) if (lower[k0] === b) k0 += 1;
  while (k0 < lower.length && /^(api|v\d+)$/.test(lower[k0])) k0 += 1;
  const rest = segs.slice(k0);
  const restL = lower.slice(k0);
  if (!rest.length) return {};
  // an exact create address the owner named (JC_ACT_CREATE=hotels/new-from-url): a create step that is not a collection
  const namedPath = method === 'POST' && !!namedCreateOf(u.pathname);
  const colls = restL.filter((_, i) => i % 2 === 0);
  const recIds = rest.filter((_, i) => i % 2 === 1);
  // an edit of an existing record (not the walk's own) says how the owner can allow it; an opted-in type (JC_EDIT_EXISTING)
  // need not be a create collection
  const editMethod = method === 'PATCH' || method === 'PUT';
  const editExisting = editMethod && rest.length % 2 === 0 && EDIT_EXISTING.includes(restL[restL.length - 2]);
  if (editMethod && rest.length % 2 === 0 && !ownIn(restL[restL.length - 2], rest[rest.length - 1]) && !editExisting) return { refuse: `a change of something this walk did not create: never${EDIT_EXISTING.length ? '' : ' (the owner can allow record types with JC_EDIT_EXISTING)'}` };
  if (!namedPath && !editExisting && !colls.every((c) => inCreate(c))) return {};
  // a record id in the address is the walk's own, or (as a parent only) of an allowed parent type
  const parentOk = (i) => ownIn(restL[i - 1], rest[i]) || (i < rest.length - 1 && PARENT_TYPES.includes(restL[i - 1]));
  // a command key at the top of the body that is not a create makes it not a create
  let top = {};
  try {
    const j0 = JSON.parse(String(text ?? ''));
    top = j0 && typeof j0 === 'object' && !Array.isArray(j0) ? j0 : {};
  } catch {
    top = Object.fromEntries(fields);
  }
  const badCommand = Object.entries(top).some(([k, v]) => /^(method|action|op|operation|type|command|cmd|verb|intent|do|_method)$/i.test(lk(k)) && typeof v === 'string' && stepWords(v).some((w) => FORBIDDEN_TYPE.test(w) || /^(publish|unpublish|share|send|pay|payment|checkout|purchase|subscribe|upgrade|delete|remove|archive|invite)$/i.test(w)));
  if (badCommand) return { refuse: 'a command to publish, share, send, pay, delete or reach people: never in act mode' };
  const notCreate = Object.entries(top).some(([k, v]) => /^(method|action|op|operation|type|command|cmd|verb|intent|do|_method)$/i.test(lk(k)) && typeof v === 'string' && !/^(create|add)/i.test(v));
  const qVerb = [...u.searchParams.entries()].some(([k, v]) => /^(action|op|operation|method|do|cmd|command|verb|intent|_method)$/i.test(k) && !/^(create|add)/i.test(v));
  if (method === 'PATCH' || method === 'PUT') {
    if (rest.length % 2 !== 0) return {}; // ends in a record id
    const last = rest[rest.length - 1];
    const editable = EDIT_EXISTING.includes(restL[restL.length - 2]);
    if (!ownIn(restL[restL.length - 2], last) && !editable) return { refuse: `a change of something this walk did not create: never${EDIT_EXISTING.length ? '' : ' (the owner can allow record types with JC_EDIT_EXISTING)'}` };
    if (recIds.slice(0, -1).some((x, i) => !parentOk(2 * i + 1))) return { refuse: 'an edit under something this walk did not create: never' };
    if (qVerb) return { refuse: 'an edit that names another action in its address: never' };
    if (ids.some((x) => x.v !== last && !ownFor(x.k, x.v, x.coll))) return { refuse: 'an edit that names something this walk did not create: never' };
    return { kind: ownIn(restL[restL.length - 2], last) ? 'edit' : 'edit-existing', segs: lower };
  }
  if (method === 'POST') {
    // publishing a record of the walk's own, only where the owner allowed it for that type
    if (rest.length >= 3 && rest.length % 2 === 1 && /^publish$/i.test(restL[restL.length - 1]) && ownIn(restL[restL.length - 3], rest[rest.length - 2]) && ALLOW_PUBLISH.includes(restL[restL.length - 3])) return { kind: 'publish', segs: lower };
    if (rest.length % 2 !== 1 && !namedPath) return {}; // a POST to a record is not a create
    if (!namedPath && recIds.some((_, i) => !parentOk(2 * i + 1))) return { refuse: 'a create inside something this walk did not create: never (the owner can allow parent types with JC_PARENT_TYPES)' };
    if (notCreate || qVerb) return {};
    // its ids: the walk's own, or the parent's own reference key pointing at the parent in the address
    const parentRefs = new Set();
    for (let i = 1; i < rest.length; i += 2) {
      const n = sing(restL[i - 1]);
      for (const k of [`${n}id`, `${n}_id`, `${n}uuid`, `${n}_uuid`]) parentRefs.add(`${k}=${rest[i]}`);
    }
    if (ids.some((x) => x.kind !== 'copy' && !ownFor(x.k, x.v, x.coll) && !parentRefs.has(`${lk(x.k).toLowerCase()}=${x.v}`) && !rest.filter((_, i) => i % 2 === 1).includes(x.v))) return { refuse: 'a create that names something this walk did not create: never' };
    return { kind: 'create', segs: lower };
  }
  return {};
}
/**
 * Every id in a body (JSON at any depth, or a form) and in the query: values under id keys (id, uuid, *_id, *Id, ids,
 * *_ids, *Ids, at any depth, array items included), id-shaped strings under any key (a uuid, a long hex, a long token
 * with a digit), and the items of an order or sequence list.
 */
/** An id key (its last word id, ids, uuid, uuids; case and - _ alike). */
const ID_LAST = (k) => /^(ids?|uuids?|pks?)$/i.test((stepWords(lk(k)).pop() ?? '').toLowerCase()) || /^_ids?$/i.test(lk(k));
/** A reference key: it points at another record (a copy source, a merge target, a parent). */
const REF_COPY = /^(template|templates|source|sources|clone_?from|copy|copy_?from|base|from)$/i;
const REF_ALWAYS = /^(merge_?into|supersedes|replaces|lock|locks|predecessor|predecessors|target|targets|duplicate_?of|parent\w*)$/i;
/** A relation key: its last word names a collection (named, or a parent or link word). */
const REL_LAST = (k) => {
  const last = (stepWords(lk(k)).pop() ?? '').toLowerCase();
  return ACT_CREATE.some((c) => singular(c.split('/')[0]) === singular(last)) || PARENT_TYPES.some((t) => singular(t) === singular(last)) || /^(parents?|owners?|projects?|workspaces?|teams?|orgs?|organi[sz]ations?|accounts?|connect|set|link|links|attach|assign|relates?|related|refs?|references?)$/.test(last);
};
/** A plural noun key (any plural word, counts included): a list of numbers under it is still an id list. */
const PLURAL_KEY = (k) => {
  const last = (stepWords(lk(k)).pop() ?? '').toLowerCase();
  return /s$/.test(last) && last.length > 3 && !/(ss|us|is)$/.test(last);
};
/** Record nouns: a key whose last word names one holds references (a bare number under "documents" is a document). */
const RECORD_NOUNS = new Set(['admin', 'editor', 'manager', 'approver', 'viewer', 'moderator', 'lead', 'author', 'reporter', 'creator', 'requester', 'child', 'children', 'dependency', 'dependencies', 'blocker', 'blocks', 'group', 'category', 'categories', 'employee', 'task', 'subtask', 'project', 'document', 'doc', 'file', 'user', 'member', 'ticket', 'issue', 'note', 'comment', 'invoice', 'product', 'customer', 'contact', 'account', 'team', 'workspace', 'folder', 'board', 'attachment', 'parent', 'report', 'alert', 'survey', 'form', 'template', 'hotel', 'trip', 'booking', 'reservation', 'memo', 'draft', 'recipient', 'assignee', 'reviewer', 'watcher', 'follower', 'subscriber', 'participant', 'questionnaire', 'item']);
const RECORD_NOUN = (k, u = null) => {
  const last = (stepWords(lk(k)).pop() ?? '').toLowerCase();
  if (u && /^(child|children|adults?|guests?|kids?|infants?)$/.test(last) && /(^|\/)(bookings?|reservations?|trips?|stays?|hotels?)(\/|$)/i.test(u.pathname)) return false;
  return RECORD_NOUNS.has(last) || RECORD_NOUNS.has(singular(last)) || PARENT_TYPES.some((t) => singular(t) === singular(last));
};
/** An id-shaped value: an integer of 1 or more (or its digits), a uuid, 24 hex, a ULID, a KSUID, a prefixed id, a gid. */
const ID_SHAPED = (v) => (/^\d+$/.test(v) && Number(v) >= 1) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) || /^[0-9a-f]{24}$/i.test(v) || /^[0-9A-HJKMNP-TV-Z]{26}$/.test(v) || (/^[0-9A-Za-z]{27}$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v)) || /^[a-z]{2,8}_[A-Za-z0-9]{6,}$/.test(v) || /^gid:\/\//i.test(v);
/** Keys whose last word holds a number as data, not as a record (the ruling's list, and the counts earlier rulings allowed). */
const NUMERIC_DATA = /^(quantity|qty|count|position|order|sort|rank|priority|index|estimate|point|duration|minute|hour|second|day|week|year|month|page|perpage|limit|offset|width|height|size|version|rating|score|percent|progress|weight|level|step|max|min|timeout|interval|retry|retrie|age|guest|traveler|passenger|kid|adult|child|children|infant|serving|calorie|rep|bedroom|bathroom|credit|like|word|chapter|token|night|room|seat|attempt|star|vote|zip|zipcode|postal|postcode|total|severity|threshold|window|capacity|length|floor|copy|copie|set|lat|lng|latitude|longitude|altitude|amount|price|cost|fee|sum|tax|discount|balance|budget|cent|subtotal)$/; // money keys are refused by their own rule
const numericData = (k) => {
  const ws = stepWords(lk(k)).map((w) => w.toLowerCase());
  const last = ws[ws.length - 1] ?? '';
  if (/^(ids?|uuids?|pks?)$/.test(last)) return false; // an *_id key stays a reference
  const first = ws[0] ?? '';
  const prev = ws[ws.length - 2] ?? '';
  return NUMERIC_DATA.test(last) || NUMERIC_DATA.test(singular(last)) || NUMERIC_DATA.test(last.replace(/s$/, '')) || /^per_?page$/i.test(lk(k)) || (ws.length >= 2 && /^(max|min|percent)$/.test(first)) || (ws.length >= 2 && /^(before|after)$/.test(last)) || (last === 'code' && /^(postal|zip)$/.test(prev));
};
const DATE_LIKE = (v) => /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/i.test(v);
/** Nouns whose values are text (a category, a customer's name, a person): never word references. */
const TEXT_NOUN = /^(category|type|status|statu|group|kind|label|customer|file|document|template|contact|person|people|admin|editor|manager|approver|viewer|moderator|lead|author|reporter|creator|requester|employee|member|user|recipient|assignee|reviewer|watcher|follower|subscriber|participant)$/;
/** Strong nouns: a word under them names a record (project: "acme"). */
const STRONG_NOUN = (w) => {
  const n = singular(String(w).toLowerCase());
  if (TEXT_NOUN.test(n)) return false;
  return ACT_CREATE.some((c) => singular(c.split('/')[0].toLowerCase()) === n || collKey(c.split('/')[0]) === collKey(w)) || PARENT_TYPES.some((t) => singular(t) === n || collKey(t) === collKey(w)) || /^(project|workspace|team|org|organi[sz]ation|account|repo|repository|parent|board|folder|space|channel|milestone|epic|sprint)$/.test(n);
};
const SELECTOR_FIELDS = new Set(['id', 'key', 'slug', 'path', 'full_path', 'fullpath', 'name', 'full_name', 'fullname', 'handle', 'number', 'iid']);
/**
 * The collection a key names, or '' when it names none: <noun>, <noun>_id, <noun>Id, <noun>ID, <noun>_ids, <noun>Ids,
 * <noun>_attributes.id and a selector object under <noun> (project.id), when the noun is a strong noun or a collection
 * the run names. Such a key takes only ids of that collection; a key that names no collection takes any own id.
 */
function collOfKey(k) {
  // the LAST collection named anywhere in the full path (segments split on . _ - and camel case):
  // 1. compounds first: adjacent words joined (line_item, workItem), and a single word folded (lineitem), that name a
  //    known collection;
  // 2a. nouns are ordinary collection words: the last one wins;
  // R1. an envelope word with an id suffix in its own segment (attribute_ids, input_id) is an ordinary collection word;
  // R2. a bare envelope segment (.attributes., .variables.) that is a run collection is that collection, except in the
  //     JSON:API places (a top-level data, data.attributes, relationships.<x>.data) and for data and input (wrappers);
  //     otherwise it defers to a run collection on its left;
  // R3. an item or object inside an unnamed same-segment compound defers to the word on its left only when that word is
  //     a run collection or a record noun (task_item_id is a task; custom_object_id is an object);
  // 2c. a "run collection" is a strong noun or a known compound, never a mere record noun;
  // "parent" names a relation (any own id); no collection word at all: the union of own ids
  const ENVELOPE = /^(data|attributes?|relationships?|inputs?|payload|params|variables?|where|connect|create|createmany|sets?|body)$/;
  const ID_W = /^(id|ids|uuid|uuids|pk|pks|key|keys|ref|refs|fk|fks|slug|number|iid)$/;
  const W = [];
  const segs = String(k ?? '').split('.').filter((x) => x && !/^\d+$/.test(x));
  segs.forEach((seg, si) => {
    const ws = stepWords(seg).map((x) => x.toLowerCase());
    ws.forEach((w, pi) => W.push({ w, si, pi, n: ws.length, seg: seg.toLowerCase() }));
  });
  const knownCompound = (c) => {
    const ck = collKey(c);
    return ck && (CREATED_IN.has(ck) || ACT_CREATE.some((x) => collKey(x.split('/')[0]) === ck) || PARENT_TYPES.some((x) => collKey(x) === ck)) ? ck : '';
  };
  const runColl = (w) => !ENVELOPE.test(w) && !ID_W.test(w) && !/^parents?$/.test(w) && (STRONG_NOUN(w) || !!knownCompound(w));
  const anyColl = (w) => !ID_W.test(w) && !/^parents?$/.test(w) && (STRONG_NOUN(w) || !!knownCompound(w));
  const segsL = segs.map((x) => x.toLowerCase());
  for (let i = W.length - 1; i >= 0; i--) {
    let w = W[i].w;
    const { si } = W[i];
    if (ID_W.test(w)) continue;
    const glued = /^(.+?)(ids?|uuids?|pks?|keys?|refs?|fks?)$/.exec(w);
    const gluedSuffix = !anyColl(w) && glued && anyColl(glued[1]);
    if (gluedSuffix) w = glued[1];
    for (let len = 3; len >= 2; len--) {
      const j = i - len + 1;
      if (j < 0 || W.slice(j, i + 1).some((x) => x.si !== si || ID_W.test(x.w))) continue;
      const c = knownCompound([...W.slice(j, i).map((x) => x.w), w].join(''));
      if (c) return c;
    }
    if (ENVELOPE.test(w)) {
      // R1: with an id suffix in its own segment it is a noun
      const suffixed = gluedSuffix || W.some((x) => x.si === si && x.pi > W[i].pi && ID_W.test(x.w));
      if (suffixed) {
        if (anyColl(w)) return collKey(knownCompound(w) || w);
        continue;
      }
      // R2: a bare envelope segment
      const bare = W[i].n === 1;
      const jsonApi = (si === 0 && w === 'data') || (w === 'attributes' && si >= 1 && segsL[si - 1] === 'data') || (w === 'data' && si >= 2 && /^relationships?$/.test(segsL[si - 2]));
      const wrapper = /^(data|input)$/.test(w);
      if (bare && !jsonApi && !wrapper && anyColl(w)) return collKey(knownCompound(w) || w);
      if (W.slice(0, i).some((x) => runColl(x.w))) continue;
      if (anyColl(w) && !jsonApi) return collKey(knownCompound(w) || w);
      continue;
    }
    if (/^parents?$/.test(w)) return '';
    const leftSame = W.slice(0, i).filter((x) => x.si === si && !ID_W.test(x.w));
    if (/^(items?|objects?)$/.test(w) && leftSame.length) {
      const nb = leftSame[leftSame.length - 1].w;
      if (runColl(nb) || RECORD_NOUNS.has(singular(nb)) || RECORD_NOUNS.has(nb)) continue; // task_item: the task
    }
    if (STRONG_NOUN(w)) return collKey(w);
    const kc = knownCompound(w);
    if (kc) return kc;
  }
  return '';
}
/** Whether an id is the walk's own for the key that names it (that collection, or any collection). */
const ownFor = (k, v, coll = '') => {
  const c = coll || collOfKey(k);
  return c ? ownIn(c, v) : CREATED.has(String(v));
};
/** Keys under these hold references, whatever their names (a where clause's slug or title names a record). */
const REF_ALL = /^(where|connect|set|connectOrCreate|connect_or_create)$/;
/** CSRF fields: never ids. */
const CSRF_KEY = /^(authenticity_?token|_token|csrfmiddlewaretoken|_csrf|csrf_?token|csrf|__RequestVerificationToken|_csrf_token)$/i;
/** Text keys: a title or name that looks like an id (Project-2026, Sprint_2026_Q4) is text, never an id. */
const TEXT_KEY = (k) => /^(title|titles|name|names|display_?name|description|desc|body|label|labels|tags?|notes?|comments?|text|summary|subject|content|message|caption|headline|slug_?text)$/i.test(lk(k)) || /^(title|name|description|summary|subject|label|caption|headline)$/i.test(stepWords(lk(k)).pop() ?? '');
/** An integer or an id-like string (a uuid, a long hex, a long token with a digit, a hex of 8 or more with a digit). */
const ID_LIKE = (v) => /^-?\d+$/.test(v) || ID_SEGMENT.test(v) || (/^[0-9a-f]{8,}$/i.test(v) && /\d/.test(v));
/**
 * Every id in a body (JSON at any depth, or a parsed form) and in the query, each with its key and a kind:
 * - "id": under an id key (any shape), under a relation key, or an id-shaped string anywhere;
 * - "list": an item of a list whose items are all integers or id-like strings (any key);
 * - "plural": an integer or id-like value under a plural noun key or a reference key that must be own;
 * - "copy": an integer or id-like value under a copy-source key (allowed on a create: copying reads it).
 */
function idsOf(text, u, parsedFields = null) {
  const out = [];
  // an id-shaped string is an id under any key but a text key (a title "Project-2026" is text)
  const idShape = (v, k) => ID_SEGMENT.test(v) && !/^\d+$/.test(v) && !TEXT_KEY(k);
  // a link to a record on the product (a HAL href, a Spring Data REST URI): its last id is a reference
  const linkId = (v) => {
    if (!/^https?:\/\//i.test(v)) return null;
    try {
      const l = new URL(v);
      if (!ACT.has(l.origin) && l.origin !== u.origin) return null;
      const ps = l.pathname.split('/').filter(Boolean);
      return ps.length >= 2 && ID_SEGMENT.test(ps[ps.length - 1]) && !ID_SEGMENT.test(ps[ps.length - 2]) ? ps[ps.length - 1] : null;
    } catch {
      return null;
    }
  };
  // an issue key (PROJ-42) under a reference key
  const issueKey = (v) => /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(v);
  // the collection written (POST /tasks, PATCH /tasks/<id>): its own <noun><suffix> keys are data (taskName on /tasks)
  const written = (() => {
    const ps = u.pathname.split('/').filter((x) => x && !ID_SEGMENT.test(x));
    return singular((ps[ps.length - 1] ?? '').toLowerCase());
  })();
  // <noun><suffix>: a strong noun, then slug, path, full_path, full_name, handle, key, ref or identifier (projectSlug)
  const nounRef = (k) => {
    const ws = stepWords(lk(k)).map((w) => w.toLowerCase());
    if (ws.length < 2) return false;
    let n = ws.length - 1;
    if (/^(name|path)$/.test(ws[n]) && ws[n - 1] === 'full') n -= 1;
    else if (!/^(slugs?|paths?|handles?|keys?|refs?|identifiers?)$/.test(ws[n])) return false;
    const noun = ws.slice(0, n).join('');
    return !!noun && singular(noun) !== written && STRONG_NOUN(noun);
  };
  const scalar = (k, t, underRel, kind0) => {
    if (!t || CSRF_KEY.test(lk(k))) return;
    if (/^(true|false|null)$/i.test(t)) return;
    // an id-shaped value anywhere must be the walk's own, unless its key holds a number as data or it is a date
    if (ID_SHAPED(t) && !numericData(k) && !DATE_LIKE(t) && !TEXT_KEY(k) && !TEST.has(norm(t)) && !/^(to|cc|bcc|recipients?|contacts?|notify_?emails?|invitees?|invites?|invite_?emails?)$/i.test(lk(k))) {
      out.push({ k, v: t, kind: REF_COPY.test(lk(k)) ? 'copy' : 'id' });
      return;
    }
    if (nounRef(k)) {
      out.push({ k, v: t, kind: 'id' });
      return;
    }
    // a bare strong noun with a word (project: "acme"); text nouns (category, customer, a person) hold text
    if (!numericData(k) && STRONG_NOUN(lk(k)) && stepWords(lk(k)).length === 1 && singular(lk(k).toLowerCase()) !== written && !REF_COPY.test(lk(k))) {
      out.push({ k, v: t, kind: 'id' });
      return;
    }
    if (TEXT_NOUN.test(singular(lk(k).toLowerCase())) && !ID_SHAPED(t)) return;
    const last = lk(k);
    const link = linkId(t);
    if (link) out.push({ k, v: link, kind: REF_COPY.test(last) ? 'copy' : 'id' });
    else if (ID_LAST(k) || underRel || idShape(t, k)) out.push({ k, v: t, kind: kind0 ?? 'id' });
    else if ((ID_LIKE(t) || issueKey(t)) && REF_COPY.test(last)) out.push({ k, v: t, kind: 'copy' });
    else if ((ID_LIKE(t) && (REF_ALWAYS.test(last) || REL_LAST(k) || RECORD_NOUN(k, u))) || (issueKey(t) && (REF_ALWAYS.test(last) || /(^|_)(key|ref)$/i.test(last) && REF_ALWAYS.test(last.replace(/_?(key|ref)$/i, ''))))) out.push({ k, v: t, kind: 'plural' });
  };
  // a list item that is an id: an integer, an all-digit string, or (under a key that is not text) an id-like string
  const listItemId = (x, k) => (typeof x === 'number' && Number.isInteger(x)) || (typeof x === 'string' && (/^-?\d+$/.test(x.trim()) || (!TEXT_KEY(k) && ID_LIKE(x.trim()))));
  const walk = (o, k, d, underRel) => {
    if (d > MAX_DEPTH || out.length > 2000) {
      out.push({ k: '(too deep or too large)', v: '(too deep or too large)', kind: 'id' });
      return;
    }
    if (Array.isArray(o)) {
      const items = o.filter((x) => x !== null && x !== undefined);
      const isIdList = items.length > 0 && items.every((x) => listItemId(x, k));
      if (isIdList) for (const x of items) out.push({ k, v: String(x).trim(), kind: REF_COPY.test(lk(k)) ? 'copy' : 'list' });
      else for (const x of o) walk(x, k, d + 1, underRel);
    } else if (o && typeof o === 'object') {
      const ks0 = Object.keys(o);
      if (typeof o.type === 'string' && (typeof o.id === 'string' || typeof o.id === 'number') && STRONG_NOUN(o.type) && !/^parents?$/i.test(o.type)) {
        const tc = collKey(o.type);
        const pc = collOfKey(k ? `${k}.id` : 'id');
        if (pc && pc !== tc) out.push({ k: `${k}.type`, v: '(a type that does not match its relationship)', kind: 'id' });
        out.push({ k: k ? `${k}.id` : 'id', v: String(o.id).trim(), kind: 'id', coll: tc });
      }
      if (k && k !== 'data.attributes' && STRONG_NOUN(lk(k)) && singular(lk(k).toLowerCase()) !== written && ks0.length && ks0.every((x) => SELECTOR_FIELDS.has(x.toLowerCase()))) {
        for (const x of ks0) if (o[x] !== null && o[x] !== undefined && typeof o[x] !== 'object' && String(o[x]).trim()) out.push({ k: `${k}.${x}`, v: String(o[x]).trim(), kind: 'id' });
        return;
      }
      // a body keyed by record ids (a Firebase update: {"42": {...}}): each key is a reference
      if (d === 0) for (const kk of Object.keys(o)) if (/^-?\d+$/.test(kk) || (ID_SEGMENT.test(kk) && /\d/.test(kk))) out.push({ k: '(record key)', v: kk, kind: 'id' });
      for (const [kk, v] of Object.entries(o)) {
        const ref = (underRel && /^(id|_id|pk|slug|key|uuid|handle|code)$/i.test(kk)) || REF_ALL.test(lk(k));
        walk(v, k ? `${k}.${kk}` : kk, d + 1, REF_ALL.test(kk) || REL_LAST(kk) || ((RECORD_NOUN(kk, u) || REF_ALWAYS.test(kk)) && v !== null && typeof v === 'object') || (underRel && /^(connect|set|link|attach|assign|add)$/i.test(kk)) || ref);
      }
    } else if (o !== null && o !== undefined) scalar(k, String(o).trim(), underRel);
  };
  const t = String(text ?? '').trim();
  let parsed = false;
  if (/^[[{]/.test(t)) {
    try {
      walk(JSON.parse(t), '', 0, false);
      parsed = true;
    } catch {
      parsed = false;
    }
  }
  if (!parsed) {
    // a parsed form or multipart body: its keys are normalised paths; a key that repeats is a list
    const fs0 = parsedFields ?? fieldsOf(t);
    const byKey = new Map();
    for (const [k, v] of fs0) byKey.set(k, [...(byKey.get(k) ?? []), v]);
    for (const [k, vs] of byKey) {
      // a form key's wrapper (task[title], Rails) is the record's own name; under a relation wrapper only a reference
      // word (tasks[connect][], project[id]) is a reference
      const parts = k.split('.');
      const relK = REL_LAST(k) || (parts.slice(0, -1).some((p) => REL_LAST(p) || RECORD_NOUN(p) || REF_ALWAYS.test(p)) && /^(id|_id|pk|slug|key|uuid|handle|code|connect|set|link|attach|assign|add)$/i.test(lk(k)));
      if (CSRF_KEY.test(lk(k))) continue;
      // a selector under a strong noun in a form (project[name]=acme on POST /tasks)
      if (parts.length >= 2 && STRONG_NOUN(parts[parts.length - 2]) && singular(parts[parts.length - 2].toLowerCase()) !== written && SELECTOR_FIELDS.has(lk(k).toLowerCase())) {
        for (const x of vs) if (String(x).trim()) out.push({ k, v: String(x).trim(), kind: 'id' });
        continue;
      }
      if (parts.some((p) => REF_ALL.test(p))) {
        for (const x of vs) if (String(x).trim()) out.push({ k, v: String(x).trim(), kind: 'id' });
        continue;
      }
      if (vs.length > 1 && vs.every((x) => listItemId(String(x), k))) for (const x of vs) out.push({ k, v: String(x).trim(), kind: REF_COPY.test(lk(k)) ? 'copy' : 'list' });
      else for (const x of vs) scalar(k, String(x).trim(), relK);
    }
  }
  for (const [k, v] of u.searchParams.entries()) scalar(normKey(k), String(v).trim(), REL_LAST(normKey(k)));
  return out;
}
/** The root field names of a GraphQL operation (aliases resolved), or [] when it cannot be read. */
function gqlRoots(q) {
  const t = String(q ?? '').replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/#[^\n]*/g, '');
  const start = t.indexOf('{');
  if (start < 0) return [];
  const roots = [];
  let depth = 0;
  let paren = 0;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (paren === 0 && c === '{') depth++;
    else if (paren === 0 && c === '}') depth--;
    else if (depth === 1 && paren === 0 && /[A-Za-z_]/.test(c) && !/[A-Za-z0-9_]/.test(t[i - 1] ?? ' ')) {
      const m = /^([A-Za-z_]\w*)(\s*:\s*([A-Za-z_]\w*))?/.exec(t.slice(i));
      if (m) {
        roots.push(m[3] ?? m[1]);
        i += m[0].length - 1;
      }
    }
  }
  return roots;
}
/** Whether a body names a change command (update, set, publish …) rather than a create. */
function changeCmdOf(fields) {
  const c = fields.filter(([k]) => /^(action|method|op|operation|command|cmd|verb|intent|do|mutation|rpc|fn|call|_?method)$/i.test(k.split('.').pop() ?? k)).map(([, v]) => words(v)).join(' ');
  return /(^| )(update\w*|upsert\w*|save\w*|write\w*|put|edit\w*|set|change\w*|modify|rename|move|assign\w*|publish\w*|close|complete|approve|reject|toggle|patch|replace|merge|transfer|share|invite|mark|delete\w*|remove\w*)( |$)/i.test(c);
}
/**
 * Ids a successful create handed back: the walk's own things from now on. Only creates the guard let through on the test
 * copy are read (see the call).
 * - Location header ids;
 * - in the JSON answer, the created record's own id: "id", "uuid" or "_id" at the top, or inside "data", "result",
 *   "item", "record", "created", "payload" or the record's own name taken from the address (POST /api/itineraries:
 *   "itinerary"), up to three levels down; "<record>Id" / "<record>_id" for that same record;
 * - a list of records only when the request itself sent a list of about the same length (a bulk create);
 * - never an id under a parent, owner, workspace, user or member key, never another record's "<other>Id", never the
 *   status code, never an id the request's address or body or the page's address already named (those existed);
 * - other ids in the answer are candidates: one becomes the walk's own only when the next page's address carries it
 *   right after the record's own name (/drafts/<id>, ?draft=<id>, ?draftId=<id>), within 20 s.
 */
const PENDING_IDS = new Map(); // id → { at, nouns }
// every id-like token seen in an earlier answer or page: such a record existed before the walk's create, so it is never learned
const SEEN_IDS = new Set();
const seeIds = (text) => {
  for (const m of String(text ?? '').slice(0, 2000000).matchAll(/[A-Za-z0-9_-]{1,64}/g)) if (ID_SEGMENT.test(m[0])) SEEN_IDS.add(m[0]);
};
const PARENT_KEY = /(parent|owner|workspace|team|org|organi[sz]ation|account|user|member|author|creator|tenant|company|agency|advisor|client|customer|project_?ref|folder)/i;
const singular = (w) => w.toLowerCase().replace(/ies$/, 'y').replace(/(ss|sh|ch|x)es$/, '$1').replace(/s$/, '');
function learnCreated(url, status, headers, body, reqBody = '', pageAt = '', reqStart = 0) {
  // an id is learned ONLY from a 201 answer to a POST to a collection: its top-level id, or its Location; never from
  // nested objects, names, slugs, keys, paths or handles; never an id the request or the page already named
  if (status !== 201) return;
  const coll = createdCollection(url);
  if (!coll) return;
  const named = new Set([...`${url} ${reqBody} ${pageAt}`.matchAll(/[A-Za-z0-9_-]{1,64}/g)].map((m) => m[0]).filter((x) => ID_SEGMENT.test(x)));
  const fresh = (v) => String(v) !== String(status) && !named.has(String(v)) && !SEEN_IDS.has(String(v));
  const ids = [];
  if (headers.location) {
    try {
      const l = new URL(headers.location, url);
      const ps = l.pathname.split('/').filter(Boolean);
      // only a Location on the same origin, naming a record of the collection the POST created in
      const lc = createdCollection(new URL(ps.slice(0, -1).join('/') ? `/${ps.slice(0, -1).join('/')}` : '/', l).toString());
      if (l.origin === new URL(url).origin && lc === coll && ps.length && ID_SEGMENT.test(ps[ps.length - 1])) ids.push(ps[ps.length - 1]);
    } catch {
      /* no Location id */
    }
  }
  try {
    const j = JSON.parse(body);
    if (j && typeof j === 'object' && !Array.isArray(j) && (typeof j.id === 'string' || typeof j.id === 'number') && ID_SEGMENT.test(String(j.id))) ids.push(String(j.id));
  } catch {
    /* no body id */
  }
  for (const x of ids) if (fresh(x)) addOwn(coll, x);
  saveOwnIds();
}
/** The collection a create POST writes to: the last collection step, or the first step of a named create path. */
function createdCollection(url) {
  let segs;
  try {
    segs = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return '';
  }
  const lower = segs.map((x) => x.toLowerCase());
  let k0 = 0;
  for (const b of BASE_PATH) if (lower[k0] === b) k0 += 1;
  while (k0 < lower.length && /^(api|v\d+)$/.test(lower[k0])) k0 += 1;
  const rest = lower.slice(k0);
  const named = namedCreateOf(`/${segs.join('/')}`);
  if (named) return collKey(named[0]);
  if (!rest.length || rest.length % 2 === 0) return '';
  return collKey(rest[rest.length - 1]);
}
/** The next page after a create: a candidate id it carries right after the record's own name becomes the walk's own. */
function confirmPending(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return;
  }
  const now = Date.now();
  const segs = u.pathname.split('/').filter(Boolean).map((x) => x.toLowerCase());
  for (const [id, p] of PENDING_IDS) {
    if (now - p.at > 20000) {
      PENDING_IDS.delete(id);
      continue;
    }
    const inPath = segs.some((x, i) => segs[i + 1] === id.toLowerCase() && p.nouns.includes(singular(x)));
    const inQuery = [...u.searchParams.entries()].some(([k, v]) => v === id && p.nouns.some((n) => [n, `${n}id`, `${n}_id`].includes(k.toLowerCase())));
    if (inPath || inQuery) {
      CREATED.add(id);
      PENDING_IDS.delete(id);
      saveOwnIds();
    }
  }
}

// imported for a probe: a context that does nothing stands in for the browser
const NOOP_PAGE = { on() {}, url: () => 'about:blank', isClosed: () => true };
const NOOP_CONTEXT = { route: async () => undefined, routeWebSocket: async () => undefined, addInitScript: async () => undefined, newPage: async () => NOOP_PAGE, on() {}, pages: () => [] };
// Explicit opt-in for managed environments. Never record the proxy URL in run.json.
function networkOptions() {
  if (env.JC_USE_ENV_PROXY !== '1') return {};
  const proxy = new URL(env.HTTPS_PROXY || env.https_proxy || '');
  if (!['http:', 'https:'].includes(proxy.protocol) || proxy.username || proxy.password)
    throw Error('Use an HTTP(S) proxy without embedded credentials');
  return { proxy: { server: proxy.origin } };
}
const browser = IMPORTED ? null : await chromium.launch({ headless: true, ...(hosted && !env.JC_CHROMIUM ? { channel: "chromium" } : {}), ...networkOptions(), ...(env.JC_CHROMIUM ? { executablePath: env.JC_CHROMIUM } : {}), args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] });
// the visible page area (never the whole screen): a 1366×768 laptop screen (the most common one) leaves 1366×650 by
// default; JC_VIEWPORT=1440x900 (any WxH page area) chooses another; a phone is an iPhone's 390×664 page area (its 390×844
// screen); a tablet as before
const VIEWPORT_SET = /^(\d{3,4})x(\d{3,4})$/i.exec(String(env.JC_VIEWPORT ?? '').trim());
const VIEWPORT = VIEWPORT_SET ? { width: Number(VIEWPORT_SET[1]), height: Number(VIEWPORT_SET[2]) } : { width: 1366, height: 650 };
const CONTEXT_OPTIONS = { serviceWorkers: 'block', ...(env.JC_DEVICE === 'phone' ? devices['iPhone 13'] : env.JC_DEVICE === 'tablet' ? devices['iPad (gen 7)'] : { viewport: VIEWPORT }) };
// G12: the product's origins may write and read the clipboard (a "Copy link" works); other origins may not
const grantClipboard = async (c) => {
  for (const o of ORIGINS) await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: o }).catch(() => {});
};
let context = IMPORTED ? NOOP_CONTEXT : await browser.newContext(CONTEXT_OPTIONS);
if (!IMPORTED) await grantClipboard(context);
let page = null;
let pending = null;
const answers = []; // what the product's server said to the walk's own writes since the last answer // an address a pop-up asked for, opened in the walk's own page after the check

const ANSWERED = new WeakSet(); // requests whose answer the route handler read itself
const privateAssets = new Set(list(env.JC_ASSET_ORIGINS));
const ROUTE_HANDLER = async (route) => {
  if (!hosted) return guardedRoute(route);
  try {
    await guardedRoute(route);
  } catch {
    // An exception in a route handler otherwise leaves the navigation pending.
    stage('nav-error');
    await route.abort('failed').catch(() => undefined);
    refuse('request', START.origin, 'The browser could not check a request. Stop this walk.', true);
  }
};
let setupSent = false, demoProduct, approvalSent = false, accessLinkOpening = false;
const accessCode = env.JC_PRIVATE_WALK === '1' && ACCESS_CODE.test(env.JC_ACCESS_CODE ?? '') ? env.JC_ACCESS_CODE : undefined;
const teamSetup = { member:env.JC_TEAM_MEMBER };
async function guardedRoute(route) {
  if (env.JC_PRIVATE_WALK === '1') {
    const request = route.request();
    const u = new URL(request.url());
    if (!setupSent && env.JC_TEAM_SETUP === '1' && u.origin===readApi &&
        request.frame() === page.mainFrame() && !request.redirectedFrom()) {
      const op = teamRequest(request, new URL(page.url()).origin, teamSetup);
      if (op) {
        if (op==='invite' && teamSetup.allowedFor!==teamSetup.workspace) return route.abort('blockedbyclient');
        if (op==='invite' || op==='accept') setupSent=true;
        const response=await route.fetch({maxRedirects:0,timeout:18000});
        if (response.status()>=300 && response.status()<400) return route.abort('blockedbyclient');
        if (op==='invite' && response.status()===201) {
          const b=await response.json();
          if (b.role!=='member'||b.email!==teamSetup.member||!/^[a-f0-9]{64}$/.test(b.token)||
              b.accept_url!==START.origin+'/app/invite#token='+b.token) return route.abort('blockedbyclient');
          // Only the paired runner receives the single-use fragment. Never
          // render it in the sender's DOM, screenshots or the walk response.
          process.send?.({teamInvite:b.token});
          return route.fulfill({response,json:{id:b.id,email:b.email,role:b.role,expires_at:b.expires_at,
            accept_url:'Private handover to the managed test member'}});
        }
        if (op==='preview' && response.ok()) teamSetup.previewed=(await response.json()).role==='member';
        return route.fulfill({response});
      }
    }
    if (accessLinkOpening && !approvalSent && accessCode && accessLinkNavigation(request, page.mainFrame(), accessCode))
      return route.continue();
    if (!approvalSent && accessCode && u.origin === readApi && request.frame() === page.mainFrame() && !request.redirectedFrom()) {
      const op = accessApprovalRequest(request, new URL(page.url()).origin, accessCode);
      if (op && new URL(page.url()).pathname === '/app/start') {
        // A single decision: never a retry, a second product or a denial.
        if (op === 'approve') approvalSent = true;
        const response = await route.fetch({maxRedirects:0, timeout:18000});
        if (response.status() >= 300 && response.status() < 400) return route.abort('blockedbyclient');
        return route.fulfill({response});
      }
    }
    if (!setupSent && ['1','2','3','4','5','first_journey'].includes(env.JC_OWNER_SETUP) && u.origin === readApi &&
        request.frame() === page.mainFrame() && !request.redirectedFrom() &&
        (env.JC_OWNER_SETUP !== 'first_journey' ? ownerSetupRequest(request, new URL(page.url()).origin, env.JC_OWNER_SETUP)
          : firstJourneyRequest(request, new URL(page.url()).origin, demoProduct))) {
      if (request.method() !== 'OPTIONS') setupSent = true;
      const response = await route.fetch({maxRedirects:0, timeout:18000});
      if (response.status() >= 300 && response.status() < 400) return route.abort('blockedbyclient');
      return route.fulfill({response});
    }
    if (u.origin === readApi && (!permitsApiRead(u, request.method(), request.resourceType(), request.headers()) || holdsSecret(u.href))) {
      if (!['GET','HEAD','OPTIONS'].includes(request.method())) {
        // Never send the write. A companion request during dashboard bootstrap
        // is not the visitor's action. Preserve the masked screen with a warning.
        const bootstrap = request.method() === 'POST' && SESSION.inSignIn &&
          ['xhr','fetch'].includes(request.resourceType()) && request.frame() === page.mainFrame() &&
          originOf(page.url()) === START.origin && !holdsSecret(u.href);
        if (bootstrap) backgroundWriteBlocked = true;
        refuse(request.method(), u.href, 'The protected browser blocked an API write. This result is incomplete.', !bootstrap);
      }
      return route.abort('blockedbyclient');
    }
    if (SESSION.inSignIn && request.isNavigationRequest())
      stage(u.origin === START.origin ? 'site-request' : 'external-request');
    if (SESSION.inSignIn && request.isNavigationRequest()) stage(request.method() === 'POST' ? 'nav-post' : 'nav-read');
    const asset = request.method() === 'GET' && ['script','stylesheet','image','font','media'].includes(request.resourceType()) && privateAssets.has(u.origin);
    if (u.protocol !== 'https:' || (!ORIGINS.has(u.origin) && !SIGNIN.has(u.origin) && !asset))
      return route.abort('blockedbyclient');
  }
  const req = route.request();
  const method = req.method().toUpperCase();
  const url = req.url();
  let fromPage = null;
  let noFrameYet = false; // Playwright 1.6x: a pop-up's first navigation comes before its frame exists (the walk's own frames always exist)
  try {
    fromPage = req.frame().page();
  } catch {
    fromPage = null;
    noFrameYet = req.isNavigationRequest();
  }
  const top = req.isNavigationRequest() && fromPage === page && req.frame() === page.mainFrame();
  if (hosted && top && method === 'GET') identity.observe(url);
  // pop-ups and new tabs: nothing they ask goes out; a page they open is opened in the walk's own page, after the check
  if ((fromPage && fromPage !== page) || noFrameYet) {
    if (req.isNavigationRequest() && method === 'GET') {
      const why = judge({ url, method, body: '', top: true });
      if (!why) {
        pending = url;
        stopped = stopped ?? `a new window was opened in this page instead (${mask(url.split('?')[0])})`;
      } else refuse(method, url, `a pop-up was not opened: ${why}`, true);
    }
    return route.abort('blockedbyclient');
  }
  // H2: while our sign-in window is held and the page has landed on the product (not a sign-in or callback page), a
  // write of the product's that is not part of the sign-in waits until the sign-in is done, then is judged as always
  // (a write from the sign-in page itself is refused by the sign-in window rule)
  if (SIGNIN_RUNNING && signingIn && !['GET', 'HEAD', 'OPTIONS'].includes(method) && landedOnProduct() && ORIGINS.has(originOf(url)) && !isSignIn(url) && !SIGNIN_PATH.test(cleanSeg(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')) && !(SIGNIN_POST && url === SIGNIN_POST.url)) {
    HELD.add(req);
    const until = Date.now() + 17000;
    while (SIGNIN_RUNNING && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    HELD.delete(req);
  }
  const kind = req.resourceType();
  if (method === 'GET' && ['script', 'stylesheet', 'image', 'font', 'media', 'manifest', 'texttrack'].includes(kind)) {
    if (holdsSecret(url)) {
      refuse(method, url, 'the test account would leave the browser: never', true);
      return route.abort('blockedbyclient');
    }
    // a "file" with no file's extension (an image pointing at /logout) is judged as an address
    let pth = '';
    try {
      pth = new URL(url).pathname;
    } catch {
      pth = '';
    }
    if (!/\.(m?js|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg|json|map|txt|vtt|webmanifest)$/i.test(pth)) {
      const w2 = judge({ url, method: 'GET', body: '', top: false });
      if (w2) {
        note(backgroundLog, { method, url: mask(url.split('?')[0]), why: w2 });
        return route.abort('blockedbyclient');
      }
    }
    return route.continue();
  }
  const body = req.postData() ?? '';
  // a method override (header or form field) is the real method
  const hdr = req.headers();
  let qOver = '';
  try {
    for (const [k, v] of new URL(url).searchParams) if (/^(x-)?(http-)?method(-override)?$|^_method$/i.test(k) && v) qOver = v;
  } catch {
    qOver = '';
  }
  const hdrOver = hdr['x-http-method-override'] || hdr['x-http-method'] || hdr['x-method-override'] || '';
  const over = hdrOver || qOver || (/(^|&)_method=([a-z]+)/i.exec(body)?.[2] ?? /name="_method"\r?\n\r?\n([a-z]+)/i.exec(body)?.[1] ?? '');
  const overM = over ? String(over).toUpperCase() : '';
  // an override to a read (POST overridden to GET) is judged as the write it is on the wire
  const realMethod = overM && !/^(GET|HEAD|OPTIONS)$/.test(overM) ? overM : method;
  const reqStart = Date.now();
  const judgeArgs = { url, body, top, target: String(hdr['x-amz-target'] ?? ''), ctype: String(hdr['content-type'] ?? ''), headers: hdr };
  // an override to PATCH, PUT or DELETE is the method (a Rails or Laravel form edit); an override to a read, an unknown
  // verb, or a header override on a collection address: both the wire method and the override are judged
  let collectionPath = false;
  try {
    const ps = new URL(url).pathname.split('/').filter(Boolean);
    collectionPath = !ID_SEGMENT.test(ps[ps.length - 1] ?? '');
  } catch {
    collectionPath = false;
  }
  const onlyOverride = /^(PATCH|PUT|DELETE)$/.test(overM) && !(hdrOver && collectionPath);
  const why = onlyOverride ? judge({ ...judgeArgs, method: overM }) : judge({ ...judgeArgs, method: realMethod }) || (realMethod !== method ? judge({ ...judgeArgs, method }) : null);
  let ours = false;
  try {
    ours = ORIGINS.has(new URL(url).origin);
  } catch {
    ours = false;
  }
  if (why) {
    // background requests (analytics, beacons, a third party's logs): refused, logged apart, never said to the walk
    if (!top && (kind === 'ping' || !ours || BACKGROUND.test(words(new URL(url).pathname))) && !isSignIn(url)) {
      note(backgroundLog, { method, url: mask(url.split('?')[0]), why });
      return route.abort('blockedbyclient');
    }
    if (!top && (ours || isSignIn(url))) refuse(method, url, `a request this page needed was refused by job-check (${why}); what the page shows next may be our doing, not the product's`, true);
    else refuse(method, url, why, top || ours || isSignIn(url));
    return route.abort('blockedbyclient');
  }
  // a write by its method on the wire or by its override (_method, X-HTTP-Method-Override)
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method) || !['GET', 'HEAD', 'OPTIONS'].includes(realMethod) || (!!overM && !['GET', 'HEAD', 'OPTIONS'].includes(overM));
  // the stop file (<out>/STOP) or SIGUSR1: no further write of any kind
  // (the cleanup's own sign-in and its recorded deletes still go after a stop: that is what the stop runs)
  // (after a stop, the cleanup's sign-in still goes while its window is open: the judge let only a sign-in through)
  if (write && stopAsked() && !(CLEANUP && CLEANUP.targets.has(url)) && !(cleaning && signingIn)) {
    refuse(method, url, 'the run was asked to stop (the STOP file or SIGUSR1): no further writes', true);
    return route.abort('blockedbyclient');
  }
  // the account model: after our own sign-in, every act-mode write to the product must carry our session
  let reqHdrs = null;
  if (ours && SESSION.active && (!SESSION.inSignIn || SU)) reqHdrs = await req.allHeaders().catch(() => ({}));
  if (write && MODE === 'act' && !signingIn && reqHdrs && ACT.has(new URL(url).origin)) {
    const notOurs = attribute(reqHdrs.cookie, reqHdrs.authorization);
    if (notOurs) {
      if (!top && (kind === 'ping' || BACKGROUND.test(words(new URL(url).pathname)))) note(backgroundLog, { method, url: mask(url.split('?')[0]), why: notOurs });
      else refuse(method, url, notOurs, true);
      return route.abort('blockedbyclient');
    }
  }
  if (write && isTestInvitation(new URL(url),realMethod,body,judgeArgs.ctype,hdr) && ++testInvitations>3) {
    refuse(method,url,'Test invitation limit reached',true);
    return route.abort('blockedbyclient');
  }
  const scopedPost = write && !SU && ACT.has(new URL(url).origin) ? scopeKind() : null;
  // the run's create cap: one place per request (two identical posts take two), reserved now that every check passed
  // L1: a socket.io or engine.io transport request (a long poll) is never a create and takes no place
  const transport = (() => {
    try {
      const tu = new URL(url);
      return tu.pathname.split('/').some((x) => /^(socket\.io|engine\.io)$/i.test(x)) || tu.searchParams.has('EIO');
    } catch {
      return false;
    }
  })();
  const place = scopedPost && !transport ? reservation(createsOfRequest(realMethod, body, hdr['content-type'])) : reservation(0);
  if (!place.ok) {
    refuse(method, url, CAP_WHY(), true);
    return route.abort('blockedbyclient');
  }
  // the switches: each use (a real send, a publish, a broadcast) takes its place under the run's cap now, and is logged
  // (recipients masked); every write under shared_account is logged too
  const switchUses = scopedPost ? switchUsesOf(url, realMethod, body, hdr['content-type'], hdr, scopedPost) ?? [] : [];
  const usesTaken = [];
  for (const use of switchUses) {
    let got;
    try {
      got = switchCount(use.switch, 1);
    } catch {
      got = null;
    }
    if (got === null) {
      for (const t of usesTaken) switchCount(t, -1);
      place.release();
      refuse(method, url, `a ${use.switch.replace('_', ' ')} past the run's cap: not sent (cap)`, true);
      return route.abort('blockedbyclient');
    }
    usesTaken.push(use.switch);
  }
  const giveBackUses = () => {
    for (const t of usesTaken.splice(0)) {
      try {
        switchCount(t, -1);
      } catch {
        /* the next use is refused when the count cannot be read */
      }
    }
  };
  // every redirect hop is judged: pages and writes are fetched here without following, and each hop is checked; after our
  // sign-in a GET to a sign-in or switch-like address is fetched here too, so its session change is seen before the page
  // acts on it (any other GET goes on as it is: a stream or a long poll is never held, and the write-time check covers it)
  if ((readApi && new URL(url).origin === readApi) || top || write || (reqHdrs && (kind === 'fetch' || kind === 'xhr') && SWITCH_PATH.test(pathWords(url)))) {
    // G5 (b): a write's answer may take WRITE_FETCH_MS (300 s by default: an assistant streaming its answer back from a
    // POST). It is still fetched here, never passed through: the browser would follow a pass-through's redirect itself,
    // unjudged (a 307 re-sends the body), so a stream reaches the page whole when it ends
    let resp;
    const fetchMs = write ? WRITE_FETCH_MS : hosted ? 14000 : 60000;
    try {
      if (top && SESSION.inSignIn) stage('nav-fetch');
      resp = await route.fetch({ maxRedirects: 0, timeout: fetchMs });
      if (readApi && new URL(url).origin === readApi && resp.status() >= 300 && resp.status() < 400 && resp.status() !== 304)
        return route.abort('blockedbyclient');
    } catch (e) {
      // G5 (a): our own cut is never silent. The request may have reached the product: a create's place is kept and
      // recorded as unknown, so the cleanup tries it
      const m = String(e?.message ?? e);
      const how = /timeout|timed out/i.test(m) ? `our fetch timed out after ${Math.round(fetchMs / 1000)} s` : `our fetch failed (${/ECONNREFUSED|refused/i.test(m) ? 'the connection was refused' : /ECONNRESET|reset|closed|socket hang up/i.test(m) ? 'the connection was closed' : 'a network error'})`;
      refuse(method, url, `job-check cut this request: ${how}. This is our limit, not the product's: report the job as could_not_tell`, true);
      if (place.n) {
        place.keep();
        if (scopedPost) recordScoped(url, realMethod, 0, {}, '', 'unknown', 'scope', String(body ?? ''), page.url());
      } else place.release();
      giveBackUses();
      return route.abort('blockedbyclient');
    }
    const s = resp.status();
    if (top && SESSION.inSignIn) stage('nav-http-' + s);
    // J2: a preview answer's token is masked in every log, like a secret
    try {
      if (realMethod === 'POST' && PREVIEW_STEP.test(cleanSeg(new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''))) {
        const pt = await resp.text().catch(() => '');
        for (const t of tokensIn([['answer', pt]])) maskToken(t);
        for (const m of pt.matchAll(/[?&](?:token|preview_?token|t|key|sig|signature)=([^&\s"'<>]{8,})/gi)) maskToken(m[1]);
      }
    } catch {
      /* nothing to mask */
    }
    if (s >= 400) giveBackUses();
    else {
      for (const use of switchUses) logSwitchUse(use, realMethod, url);
      if (scopedPost === 'shared' && write) logSwitchUse({ switch: 'shared_account', to: [] }, realMethod, url);
    }
    // a sign-in host's answer: our window's tokens and grants (G1), or a silent refresh of our own session (G2)
    if (isSignIn(url) && (SESSION.inSignIn || SESSION.active)) {
      const tj = /json/i.test(resp.headers()['content-type'] ?? '') ? await resp.text().catch(() => null) : null;
      tokenExchange(url, realMethod, body, tj, resp.headers().location ?? null);
    }
    // the answer, before the page sees it: a session cookie set or rotated, tokens, who the product says is signed in
    if (reqHdrs || SESSION.inSignIn) {
      ANSWERED.add(req);
      const json = /json/i.test(resp.headers()['content-type'] ?? '');
      const text = json ? await resp.text().catch(() => null) : null;
      watchAnswer(url, reqHdrs?.cookie, reqHdrs?.authorization, resp.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value), text, realMethod);
    }
    if (s >= 300 && s < 400 && resp.headers().location) {
      const next = new URL(resp.headers().location, url).toString();
      const keeps = s === 307 || s === 308;
      if (top && SESSION.inSignIn) stage(originOf(next) === START.origin ? 'nav-back' : 'nav-onward');
      if (hosted && top && SESSION.inSignIn && !keeps && identity.redirect(url, next)) stage('nav-bound');
      const why2 = judge({ url: next, method: keeps ? method : 'GET', body: keeps ? body : '', top: true });
      if (why2) {
        if (hosted && top) stage(why2.startsWith('a one-use') ? 'nav-onetime' : 'nav-denied');
        refuse(method, next, `a redirect to ${why2}`, true);
        // the create was sent and answered with a redirect we refuse: its place is kept and it is recorded as "unknown",
        // so the cleanup tries it (the ruling of 7 Dec)
        if (place.n) {
          place.keep();
          if (scopedPost) recordScoped(url, realMethod, s, resp.headers(), await resp.text().catch(() => ''), 'unknown', 'scope', String(body ?? ''), page.url());
        }
        return route.abort('blockedbyclient');
      }
    }
    // a reserved create: kept when the server took it (a PUT only when it answered 201 Created), else given back; a
    // create the server took in the account scope is recorded for the cleanup
    if (place.n) {
      if (s >= 400 || (realMethod === 'PUT' && s !== 201)) place.release();
      else {
        // L2: the place is kept only when the answer names a new record (a new Location, or a new id createdIdOf finds);
        // a 2xx with none (a metrics batch, bulk analytics) gives it back, and is recorded as before
        const answerText = await resp.text().catch(() => '');
        const loc = resp.headers().location ? rawLocationOf(url, resp.headers().location) : null;
        const named = (loc && locationFresh(url, loc, String(body ?? ''), page.url())) || !!createdIdOf(url, realMethod, s, answerText, String(body ?? ''), page.url());
        if (named) place.keep();
        else place.release();
        if (scopedPost) recordScoped(url, realMethod, s, resp.headers(), answerText, 'made', 'scope', String(body ?? ''), page.url());
      }
    }
    if (write) {
      note(writesLog, { method: realMethod, url: mask(url.split('?')[0]), signIn: signingIn, status: s, ...(scopedPost ? { scope: scopedPost } : {}) });
      if (SU && SU.state === 'sent' && realMethod === 'POST' && SU.url === url) {
        SU.answer = s;
        if (s >= 400) SU.answerText = (await resp.text().catch(() => '')).slice(0, 2000);
      }
      if (!BACKGROUND.test(words(new URL(url).pathname)) && kind !== 'ping') answers.push(`${realMethod} ${mask(new URL(url).pathname)}: the server said ${s}`);
      // a create's answer (never a read, a live-connection message or a sign-in)
      const lastStep0 = (new URL(url).pathname.split('/').filter(Boolean).pop() ?? '').toLowerCase();
      // only a create on the act origins the guard let through: never a read-like last step, a listed calculation, a
      // GraphQL read or update, a live-connection message or a sign-in
      let createLike = false;
      try {
        const rb0 = readBody(String(body ?? ''), String(hdr['content-type'] ?? ''));
        const f0 = rb0.fields;
        const q0 = f0.filter(([k]) => /^query$/i.test(k)).map(([, v]) => v).join(' ');
        const shape0 = actShape(new URL(url), realMethod, f0, q0, /\b(mutation|subscription)\b/.test(q0) || /\b(mutation|subscription)\b/.test(String(body ?? '')), false, String(body ?? ''), rb0.problem);
        createLike = MODE === 'act' && ACT.has(new URL(url).origin) && (shape0.kind === 'create' || shape0.kind === 'gql-create') && !listedPath(new URL(url).pathname);
      } catch {
        createLike = false;
      }
      let learned = false;
      if (realMethod === 'POST' && !signingIn && createLike && !/socket\.io|engine\.io|transport=/.test(url)) {
        const before = CREATED.size;
        const answer = await resp.text().catch(() => '');
        learnCreated(url, s, resp.headers(), answer, String(body ?? ''), page.url(), reqStart);
        // a create of the frozen firewall (a given account, not isolated) is cleaned up the same way (ruling of 7 Dec)
        if (!scopedPost && CREATED.size > before && s < 400) recordScoped(url, realMethod, s, resp.headers(), answer, 'made', 'fallback', String(body ?? ''), page.url());
        learned = CREATED.size > before;
      }
      // (a create whose collection the create rules could not name, such as /reports/bulk, falls through to here too)
      if (!learned && !signingIn && !place.n && s >= 200 && s < 300 && !/socket\.io|engine\.io|transport=/.test(url) && !BACKGROUND.test(words(new URL(url).pathname)) && kind !== 'ping') {
        // the coordinator's ruling of 12 Dec: any other 2xx write that names a new record (a look-allowed POST such as a
        // bulk report, a PUT that makes one) made it in this run: it is recorded for the cleanup, whatever rule let it pass
        const answer = await resp.text().catch(() => '');
        const idNew = newIdOfWrite(url, realMethod, s, answer, String(body ?? ''), page.url());
        const loc = resp.headers().location ? rawLocationOf(url, resp.headers().location) : null;
        if (idNew || (loc && locationFresh(url, loc, String(body ?? ''), page.url()))) {
          recordScoped(url, realMethod, s, resp.headers(), answer, 'made', scopedPost ? 'scope' : 'fallback', String(body ?? ''), page.url(), idNew);
          note(writesLog, { method: realMethod, url: mask(url.split('?')[0]), tracked: 'a new record this write made, kept for the cleanup' });
        }
      }
    }
    if (hosted && top && SESSION.inSignIn && s >= 300 && s < 400 && resp.headers().location) {
      // Playwright routes only the first request of a browser redirect chain.
      // Issue each approved GET as a new browser navigation so the next hop is
      // intercepted too. Never relay a POST body, auth header or provider HTML.
      const next = new URL(resp.headers().location, url);
      const safe = next.protocol === 'https:' && !next.username && !next.password &&
        !holdsSecret(next.href) && (next.origin === START.origin || SIGNIN.has(next.origin)) &&
        ([301,302,303].includes(s) || ([307,308].includes(s) && method === 'GET'));
      if (!safe || ++SESSION.pending.hops > 10) {
        refuse(method, START.origin, 'The identity redirect is outside the approved sign-in flow.', true);
        return route.abort('blockedbyclient');
      }
      // route.fetch shares the context cookie jar. Discard redirect headers and
      // use a no-script, no-referrer document with a single escaped destination.
      const target = next.href.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      stage('nav-fulfill');
      await route.fulfill({
        status: 200,
        headers: { 'content-type':'text/html; charset=utf-8', 'cache-control':'no-store',
          'referrer-policy':'no-referrer', 'content-security-policy':"default-src 'none'; base-uri 'none'; form-action 'none'" },
        body: '<!doctype html><meta http-equiv="refresh" content="0;url=' + target + '">'
      });
      stage('nav-sent');
      return;
    }
    if (hosted && top && identity.matches(new URL(url))) identity.clear();
    return route.fulfill({ response: resp });
  }
  return route.continue();
};
await context.route('**/*', ROUTE_HANDLER);
// the product's other answers: a marked cookie rotating or set elsewhere, and "who am I" answers naming another account
const CONTEXT_RESPONSE = async (r) => {
  if (env.JC_TEAM_MEMBER && teamSetup.workspace && r.request().method()==='GET' &&
      r.url()===readApi+'/api/organizations/'+teamSetup.workspace+'/invites') {
    teamSetup.allowedFor=undefined;
    try {
      const invites=await r.json();
      // The normal invitation form replaces the previous link if a managed
      // pair was lost. Never replace a pending owner invitation.
      if (r.ok() && Array.isArray(invites) && invites.every(i=>typeof i.email==='string' &&
        (i.status==='expired'||i.email.toLowerCase()!==teamSetup.member.toLowerCase()||i.role==='member'))) teamSetup.allowedFor=teamSetup.workspace;
    } catch {}
  }
  if ((env.JC_OWNER_SETUP === 'first_journey' || env.JC_TEAM_MEMBER) && r.url() === readApi + '/api/products' &&
      r.request().method() === 'GET' && r.status() === 200) {
    demoProduct = undefined;
    teamSetup.workspace=undefined;
    try {
      const {products}=await r.json();
      demoProduct=ownedDemo(products);
      if (env.JC_TEAM_MEMBER) teamSetup.workspace=teamWorkspace(products);
    } catch {}
  }
  if (!SESSION.active && !SESSION.inSignIn) return;
  try {
    const rq = r.request();
    if (ANSWERED.has(rq)) return; // already read before the page saw it
    const u = new URL(rq.url());
    if (!ORIGINS.has(u.origin) && !(SESSION.inSignIn && (SIGNIN.has(u.origin) || isSignIn(rq.url())))) return;
    const sc = (await r.headersArray()).filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
    const json = /json/i.test(r.headers()['content-type'] ?? '');
    const h = SESSION.inSignIn ? {} : await rq.allHeaders();
    if (isSignIn(rq.url())) tokenExchange(rq.url(), rq.method(), rq.postData() ?? '', json ? await r.text().catch(() => null) : null, r.headers().location ?? null);
    const body = json ? await r.text().catch(() => null) : null;
    watchAnswer(rq.url(), h.cookie, h.authorization, sc, body, rq.method());
  } catch {
    /* a closed page */
  }
};
context.on('response', CONTEXT_RESPONSE);
// sockets: never in look mode from the page to the server; in act mode each message is judged as a write
const SOCKET_HANDLER = (ws) => {
  const u = ws.url();
  let origin = '';
  try {
    origin = new URL(u).origin.replace(/^ws/, 'http');
  } catch {
    return ws.close();
  }
  if (origin === readApi || !ORIGINS.has(origin)) return refuse('WS', u, 'a socket off the product: not opened', false), ws.close();
  const server = ws.connectToServer();
  // in act mode after our sign-in: only a socket opened in our current session, whose address and messages carry no token
  // our sign-in did not give
  const epoch = SESSION.epoch;
  let badAddress = null;
  if (MODE === 'act' && SESSION.active) {
    try {
      for (const [k, v] of new URL(u).searchParams) if (/token|jwt|auth|access|session|key/i.test(k) && v.length >= 16 && !SESSION.bearers.has(v)) badAddress = `its address carries a ${k} our sign-in did not give`;
    } catch {
      badAddress = null;
    }
  }
  const sessionWhy = (m) => {
    if (MODE !== 'act' || !SESSION.active) return null;
    if (SESSION.inSignIn || epoch !== SESSION.epoch) return 'a socket opened outside our current session: its messages are not sent';
    return sessionRefusal() ?? badAddress ?? (tokensIn([['message', String(m)]]).some((t) => !SESSION.bearers.has(t)) ? 'it carries a token our sign-in did not give' : null);
  };
  ws.onMessage((m) => {
    const why = stopAsked() ? 'the run was asked to stop' : sessionWhy(m) ?? judge({ url: wsJudgeUrl(u), method: 'POST', body: String(m), top: false });
    if (why) return refuse('WS', u, `a socket message: ${why}`, true);
    // a create sent over the live connection in the account scope takes its place under the run's cap
    if (MODE === 'act' && ACT.has(origin) && scopeKind()) {
      const n = socketFrames(String(m)).events.filter((ev) => CREATE_WORD.test(flatWords((/^\s*\[\s*"([^"]*)"/.exec(ev) ?? [])[1] ?? ''))).length;
      const pl = reservation(n);
      if (!pl.ok) return refuse('WS', u, `a socket message: ${CAP_WHY()}`, true);
      pl.keep();
    }
    server.send(m);
  });
};
await context.routeWebSocket(/.*/, SOCKET_HANDLER);
const INIT_SCRIPT = () => {
  // Where the visitor last pressed or typed, so a plain scroll moves that panel, as a person's wheel would.
  try {
    if (!window.__jcLastTouch) {
      const mark = (e) => { if (e.target instanceof Element) window.__jcLastTouch = e.target; };
      addEventListener('pointerdown', mark, true);
      addEventListener('focusin', mark, true);
      window.__jcLastTouch = document.documentElement;
    }
  } catch {}
  // G12: what the product copies is counted (its length only); the text itself is never read back or kept
  try {
    const cb = navigator.clipboard;
    if (cb && cb.writeText && !cb.__jc) {
      const write = cb.writeText.bind(cb);
      // J2: the last copied text stays in this page only, for an explicit keep (never said or logged)
      let last = null;
      Object.defineProperty(window, '__jcTakeCopy', { value: () => { const t = last; last = null; return t; }, configurable: true });
      cb.writeText = (t) => {
        window.__jcCopied = String(t ?? '').length;
        last = String(t ?? '').slice(0, 4000);
        return write(t);
      };
      cb.__jc = true;
    }
  } catch {
    /* no clipboard here */
  }
  const seen = (window.__jcMsgs = window.__jcMsgs || []);
  const SEL = '[role=status],[role=alert],[aria-live],.toast,[class*="toast" i],[class*="snackbar" i],[class*="notification" i],[class*="flash" i],[class*="alert" i]';
  const take = (el) => {
    const t = String(el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (t && !seen.includes(t)) seen.push(t);
  };
  new MutationObserver((ms) => {
    const changed = new Set();
    for (const m of ms) {
      const nodes = m.type === 'characterData' ? [m.target.parentElement] : m.addedNodes;
      if (m.target.nodeType === 1) { const box = m.target.closest(SEL); if (box) changed.add(box); }
      for (const n of nodes) {
        if (!n || n.nodeType !== 1) continue;
        const box = n.closest ? n.closest(SEL) : null;
        if (box) changed.add(box);
        if (n.querySelectorAll) for (const x of n.querySelectorAll(SEL)) changed.add(x);
      }
    }
    for (const el of changed) take(el);
  }).observe(document, { subtree: true, childList: true, characterData: true });
};
await context.addInitScript(INIT_SCRIPT);
page = await context.newPage();
let lastMainNav = Date.now();
const ON_FRAMENAV = (f) => {
  if (hosted && SESSION.inSignIn && f === page.mainFrame()) {
    stage(originOf(f.url()) === START.origin ? 'site-commit' : 'external-commit');
  }
  if (f === page.mainFrame()) lastMainNav = Date.now();
  if (f === page.mainFrame() && PENDING_IDS.size) confirmPending(f.url());
  if (!signingIn || f !== page.mainFrame()) return;
  try {
    const u = new URL(f.url());
    // (the driver's own sign-in ends its window itself, once the page is back and quiet: see signinSettled)
    if (!SESSION.inSignIn && ORIGINS.has(u.origin) && !/(^| )(login|log in|signin|sign in|auth|callback|sso|session|sessions)( |$)/i.test(words(u.pathname))) signingIn = false;
  } catch {
    /* about:blank */
  }
};
page.on('framenavigated', ON_FRAMENAV);
// the page's requests in flight and its last network activity (the sign-in window waits for the page to go quiet)
const NET = { inflight: new Set(), last: Date.now() };
const ON_REQ = (r) => (NET.inflight.add(r), (NET.last = Date.now()));
const ON_REQ_DONE = (r) => (NET.inflight.delete(r), (NET.last = Date.now()));
const HELD = new Set(); // writes held until our sign-in is done (not counted as the page's network activity)
let SIGNIN_RUNNING = false; // the driver's own signin action is running (its window, then marking the session)
const landedOnProduct = () => {
  try {
    const u = new URL(page.url());
    return ORIGINS.has(u.origin) && !/(^| )(login|log in|signin|sign in|auth|callback|sso|session|sessions)( |$)/i.test(words(u.pathname));
  } catch {
    return false;
  }
};
const watchNet = (pg) => {
  pg.on('request', ON_REQ);
  pg.on('requestfinished', ON_REQ_DONE);
  pg.on('requestfailed', ON_REQ_DONE);
};
watchNet(page);
/** H1: our sign-in window ends only when the page is back on an act origin (the product's origins in look mode) and the
 * network has been quiet for 2 s, so the redirects after the sign-in (an /authorize/resume, the app's callback) and the
 * app's own token exchange fall inside it; while a code our window saw has no token answer yet, it waits on; 15 s at
 * most. Off the product, 4 s of quiet ends it (a refused sign-in). */
async function signinSettled() {
  const home = ACT.size ? ACT : ORIGINS;
  const until = Date.now() + (hosted ? 9000 : 15000);
  while (Date.now() < until) {
    let on = false;
    try {
      on = home.has(new URL(page.url()).origin);
    } catch {
      on = false;
    }
    const quiet = [...NET.inflight].every((r) => HELD.has(r)) ? Date.now() - NET.last : 0;
    // a code our window saw whose token answer has not come yet: the app is still to exchange it, keep the window
    const codeWaiting = (SESSION.pending.grants?.length ?? 0) > 0 && !(SESSION.pending.signin?.length ?? 0);
    if (quiet >= (on ? 2000 : 4000) && !(on && codeWaiting)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}
// A new tab is closed, but said on the next answer with its address (a client preview opened in a new tab
// and looked like "nothing happened"). Open the same address with goto where the walk allows it.
const NEW_TABS = [];
const ON_NEW_PAGE = (p) => {
  if (p === page) return;
  // its address once it has one (a tab starts at about:blank), then closed, as before, at most ~3 s later
  void p.waitForURL((u) => u.href !== 'about:blank', { timeout: 2500 }).catch(() => undefined).then(() => {
    try { if (NEW_TABS.length < 5) NEW_TABS.push(p.url()); } catch { /* gone */ }
    p.close().catch(() => undefined);
  });
};
context.on('page', ON_NEW_PAGE);
let n = 0;
let actStart = Date.now(); // when the current action reached the product, for its "ms": set again right before a press, so finding
// the control and our own scroll to it are not charged to the product

// ── the problems register: the product's console errors, page errors and failed requests (never our own refusals) ──
const problemsNow = []; // since the last answer
let problemCount = 0;
const problem = (o) => {
  const p = { step: n, ...o };
  if (p.text) p.text = mask(String(p.text).replace(/\s+/g, ' ').slice(0, 300));
  if (p.url) p.url = mask(String(p.url).split('?')[0].slice(0, 300));
  problemCount += 1;
  note(problemsLog, p);
  if (problemsNow.length < 20) problemsNow.push(p);
};
const watchPage = (pg) => {
  pg.on('console', (m) => m.type() === 'error' && !/^Failed to load resource/.test(m.text()) && problem({ kind: 'console', text: m.text(), url: m.location()?.url || '' }));
  pg.on('pageerror', (e) => problem({ kind: 'page error', text: String(e?.message ?? e).split('\n')[0] }));
  pg.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? '';
    if (['stylesheet','font','script'].includes(r.resourceType()) && !/ERR_ABORTED/i.test(why)) degraded.add(r.resourceType());
    if (/BLOCKED_BY_CLIENT|ERR_ABORTED/i.test(why)) return; // our guard's refusals, and the page's own cancellations
    problem({ kind: 'failed request', method: r.method(), url: r.url(), text: why });
  });
  pg.on('response', (r) => {
    if (r.status() >= 400 && ['stylesheet','font','script'].includes(r.request().resourceType())) degraded.add(r.request().resourceType());
    if (r.status() >= 400) problem({ kind: 'failed request', method: r.request().method(), url: r.url(), status: r.status() });
  });
};
const degraded = new Set();
watchPage(page);
const PAGE_RESPONSE = async (r) => {
  try {
    const t = r.headers()['content-type'] ?? '';
    if (!/json|html|text|javascript/.test(t)) return;
    const body0 = await r.text();
    if (body0.length < 2000000) seeIds(body0);
    seeIds(r.url());
  } catch {
    /* gone */
  }
};
page.on('response', PAGE_RESPONSE);
function problemsSummary() {
  const groups = new Map();
  for (const l of (() => {
    try {
      return fs.readFileSync(problemsLog, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x));
    } catch {
      return [];
    }
  })()) {
    const k = [l.kind, l.status ?? '', l.method ?? '', l.url ?? '', l.kind === 'failed request' ? '' : l.text ?? ''].join('|');
    const g = groups.get(k) ?? { kind: l.kind, ...(l.status ? { status: l.status } : {}), ...(l.method ? { method: l.method } : {}), ...(l.url ? { url: l.url } : {}), ...(l.text ? { text: l.text } : {}), count: 0, steps: [] };
    g.count += 1;
    if (g.steps.length < 10 && !g.steps.includes(l.step)) g.steps.push(l.step);
    groups.set(k, g);
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count);
  fs.writeFileSync(path.join(OUT, 'problems-summary.json'), JSON.stringify(list, null, 1));
  return { count: problemCount, distinct: list.length, file: path.join(OUT, 'problems-summary.json') };
}

// ── the action log: every action, numbered; each answer says its line, and each verdict cites lines ──
let logLine = 0;

// ── the walk's record (witness.mjs): what this driver saw itself, kept in walk.json for connect.mjs. A verdict that this
// record does not support is refused there, whatever a report says. Nothing of the done-when record goes into an answer.
const WITNESS = doneWhenWitness(DONE_WHEN.items);
// who the visitor was within its role (visitor/people.mjs): recorded, never given to the page or read by the driver
const PERSON = personOf(env.JC_PERSON);
const WALK = {
  startedAt: new Date().toISOString(),
  viewport: null, // the browser's CSS viewport as it is (the one the action lines carry), never taken from the device's name
  build: { mark: null, markAtEnd: null },
  preflight: { start: null },
  endProbe: null,
  signIn: { tried: 0, failed: false },
  sessionLost: false,
  budget: false,
  guardStops: [], // the action-log lines our guard stopped
  ended: false,
  interruption: null,
};
let seenNow = ''; // what was on the screen of the last answer (its words, its frames', passing messages): for the record only
let seenMsgs = []; // the passing messages among them
// the words in view, as the visitor is given them (lane 6): words further down the page were on nobody's screen. A start that
// cannot be read keeps the whole page's words (a claim then has to be new to the page); a later screen keeps its messages.
async function seenInView(start = false) {
  const words = await REALISM.words(realismCtx(null));
  if (words === undefined || (words === null && start)) return; // JC_REALISM=off, or nothing better at the start
  seenNow = [words ?? '', ...seenMsgs].join('\n');
}
const walkFile = path.join(OUT, 'walk.json');
function saveWalk() {
  if (IMPORTED) return;
  const facts = { ...WALK, guardStopNearEnd: WALK.guardStops.some((l) => l > logLine - 4), stopAsked: stopAsked() };
  // until the walk is stopped through the driver its end is unknown: the code is final only with ended: true
  WALK.interruption = classifyInterruption(facts);
  try {
    fs.writeFileSync(walkFile, JSON.stringify({
      schema: WALK_SCHEMA,
      plugin: pluginInfo(),
      startedAt: WALK.startedAt,
      ...(WALK.ended ? { endedAt: new Date().toISOString() } : {}),
      ended: WALK.ended,
      lines: logLine,
      viewport: WALK.viewport,
      device: deviceOfViewport(WALK.viewport),
      ...(PERSON ? { person: PERSON } : {}),
      build: WALK.build,
      preflight: WALK.preflight,
      ...(WALK.endProbe ? { endProbe: WALK.endProbe } : {}),
      signIn: WALK.signIn,
      doneWhen: WITNESS.items.length ? { items: WITNESS.items, seen: WITNESS.record() } : null,
      interruption: WALK.interruption,
    }, null, 1));
  } catch { /* the record is missing then, and connect.mjs says so */ }
}
/**
 * The probe of the start page, before and after a walk: does the site answer, and which build does it serve. It runs in
 * its own cookie-less context, so the walk's session never sees it. A redirect is followed only inside the product.
 * 502, 503, 504 and no answer are "unreachable" (a site that is down or mid-deploy); any other answer is the product's.
 */
async function probeStart() {
  let ctx = null;
  try {
    ctx = await browser.newContext({ serviceWorkers: 'block' });
    let url = START.toString();
    for (let hop = 0; hop < 5; hop++) {
      const r = await ctx.request.get(url, { maxRedirects: 0, timeout: Math.max(1000, Number(env.JC_PROBE_MS) || 15000), failOnStatusCode: false });
      const status = r.status();
      const to = status >= 300 && status < 400 ? r.headers().location : null;
      if (to) {
        const next = new URL(to, url);
        if (!ORIGINS.has(next.origin)) return { ok: true, status, mark: null };
        url = next.toString();
        continue;
      }
      if ([502, 503, 504].includes(status)) return { ok: false, status };
      const html = /html/i.test(r.headers()['content-type'] ?? '') ? await r.text().catch(() => '') : '';
      return { ok: true, status, mark: buildMarkOf(html, url) };
    }
    return { ok: true, status: 310, mark: null };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    await ctx?.close().catch(() => undefined);
  }
}
/** What every answer's facts add to the record (the sign-in's result, a lost session, the budget). */
function noteWalk(out) {
  if (!out) return;
  if (out.session) WALK.signIn = { tried: WALK.signIn.tried + 1, failed: false };
  else if (out.signInStatus) WALK.signIn = { tried: WALK.signIn.tried + 1, failed: true };
  if (out.couldNotTell && !out.signedUp && SESSION.state !== 'failed') WALK.sessionLost = true;
  if (out.budget) WALK.budget = true;
}
const SITE_DOWN = 'The site did not answer when this walk began, so nothing was walked. Stop: this says nothing about the product.';
// G24: a chain's hand-over (JC_HANDOVER: {gives: link | record, id?, link?}), set by the skill for the walk after the one that
// made the record: its id, or the record steps of the handed link on a product origin, are this walk's to act on (in memory
// only); logged once in the action log (masked)
const HANDOVER = (() => {
  let h = null;
  try {
    h = JSON.parse(env.JC_HANDOVER ?? 'null');
  } catch {
    h = null;
  }
  if (!h || typeof h !== 'object') return null;
  const gives = ['link', 'record', 'invite', 'text'].includes(h.gives) ? h.gives : 'record';
  const ids = [];
  if (typeof h.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(h.id)) ids.push(h.id);
  let linkPath = null;
  if (typeof h.link === 'string') {
    try {
      const l = new URL(h.link, START);
      if (ORIGINS.has(l.origin)) {
        linkPath = l.pathname;
        const segs = l.pathname.split('/').filter(Boolean).map(cleanSeg);
        segs.forEach((x, i) => {
          if (ID_SEGMENT.test(x) || /^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]{5,}$/.test(x)) {
            ids.push(x);
            if (i > 0) addOwn(segs[i - 1], x);
          }
        });
      }
    } catch {
      linkPath = null;
    }
  }
  if (typeof h.id === 'string' && ids.includes(h.id) && typeof h.collection === 'string') addOwn(h.collection, h.id);
  for (const id of ids) CREATED.add(id);
  // G24b: a short link may name no record itself; its redirect target does (resolved when the driver starts)
  if (!ids.length && !linkPath) return null;
  try {
    fs.mkdirSync(path.dirname(actionsLog), { recursive: true });
    note(actionsLog, { line: 0, action: 'handover', gives, records: ids.map((x) => mask(x)), ...(linkPath ? { path: mask(linkPath) } : {}) });
  } catch {
    /* the log is written from the first action on */
  }
  return { gives, ids, link: linkPath ? new URL(h.link, START).href : null };
})();
/** The id-like steps of a handed address: each one handed over (and the step before it its collection). */
function handIds(pathname) {
  const out = [];
  const segs = String(pathname).split('/').filter(Boolean).map(cleanSeg);
  segs.forEach((x, i) => {
    if (ID_SEGMENT.test(x) || /^[A-Za-z0-9_-]*\d[A-Za-z0-9_-]{5,}$/.test(x)) {
      out.push(x);
      if (i > 0) addOwn(segs[i - 1], x);
      CREATED.add(x);
    }
  });
  return out;
}
/** G24b: follow a handed link's redirects (GET only, on the product's origins, at most 5 hops): the record the final
 * address names is handed over too. A short link (/r/<short>) names only its target's record. */
async function resolveHandover() {
  if (!HANDOVER?.link) return;
  let at = HANDOVER.link;
  for (let hop = 0; hop < 5; hop++) {
    const r = await context.request.get(at, { maxRedirects: 0, timeout: 10000 }).catch(() => null);
    const loc = r && r.status() >= 300 && r.status() < 400 ? r.headers().location : null;
    if (!loc) break;
    let next;
    try {
      next = new URL(loc, at);
    } catch {
      break;
    }
    if (!ORIGINS.has(next.origin)) break;
    at = next.href;
    for (const id of handIds(next.pathname)) if (!HANDOVER.ids.includes(id)) HANDOVER.ids.push(id);
  }
  if (at !== HANDOVER.link) {
    try {
      note(actionsLog, { line: 0, action: 'handover', gives: HANDOVER.gives, records: HANDOVER.ids.map((x) => mask(x)), final: mask(new URL(at).pathname) });
    } catch {
      /* the log is written from the first action on */
    }
  }
}
// A recording belongs to this one walk. It never includes cleanup or a second account.
const wantsRecording = env.JC_RECORD === '1' && !env.JC_CLEANUP_ALL;
let walkRecording = null;
let recordingEnded = false;
async function recordWalk(attached) {
  if (!wantsRecording || walkRecording || recordingEnded) return;
  try {
    const { beginWalk } = await import('./walk-recording.mjs');
    walkRecording = await beginWalk({context,page,origin:START.origin,out:OUT,attached,rewind:env.JC_REWIND === '1',
      values: () => [...FORMS, ...SESSION.bearers, TOKEN]});
  } catch { /* a missing recorder must not change the result of the check */ }
}
async function finishWalk() {
  if (!wantsRecording) return undefined;
  recordingEnded = true;
  try {
    if (walkRecording) return await walkRecording.save(page);
  } catch { /* do not print page text */ }
  return {saved:false, reason:'No safe recording available'};
}
function logAction(a, out, before = null) {
  logLine += 1;
  if (!recordingEnded && walkRecording) walkRecording.step(logLine, page.url());
  const what = Object.fromEntries(['action', 'name', 'near', 'index', 'url', 'direction', 'in', 'until', 'seconds', 'key', 'label', 'option', 'text', 'route'].filter((k) => a[k] !== undefined).map((k) => [k, mask(String(a[k])).slice(0, 200)]));
  const result = out?.error ? 'error' : out?.covered ? 'covered' : out?.refused ? 'refused' : out?.stoppedByGuard ? 'stopped by our guard' : out?.stopped ? 'walk ended' : out?.notDone ? 'not done (timed out)' : 'done';
  // W2: the visitor's own words for this action (why it did it, what it expected), masked, at most 160 characters
  const own = (v) => mask(String(v).replace(/\s+/g, ' ').trim()).slice(0, 160);
  note(actionsLog, {
    line: logLine,
    ...what,
    ...(a.why !== undefined && String(a.why).trim() ? { visitorWhy: own(a.why) } : {}),
    ...(a.expect !== undefined && String(a.expect).trim() ? { expected: own(a.expect) } : {}),
    result,
    ...(out?.refused ? { why: out.refused } : {}),
    // the banner rule: what covered the press (its kind and first words), and an answer to that overlay after it
    ...(out?.covered ? { coveredBy: out.covered } : {}),
    ...(out?.bannerAnswer ? { bannerAnswer: true, answers: out.bannerAnswer } : {}),
    ...(out?.error ? { why: out.error } : {}),
    ...(out?.notDone ? { why: out.notDone } : {}),
    ...(out?.stoppedByGuard ? { why: out.stoppedByGuard } : {}),
    ...(out?.step ? { step: out.step } : {}),
    ...(out?.url ? { screen: out.url, title: out.title } : {}),
    ...(out?.messagesSeen?.length ? {messagesSeen: out.messagesSeen} : {}),
    ...(out?.signInStatus ? {signInStatus: out.signInStatus} : {}),
    ...(out?.resourceWarning ? {resourceWarning: out.resourceWarning} : {}),
    ...(out?.meaning?.length ? { meaning: out.meaning } : {}),
    ...(out?.screenshot ? { screenshot: path.basename(out.screenshot) } : {}),
    // the driver's own check of that picture, and (only with JC_DONE_WHEN) which done-when words this screen showed
    ...(out?.frameCheck ? { frameCheck: out.frameCheck, ...(out.frameRetried ? { frameRetried: true } : {}) } : {}),
    ...(out?.step && WITNESS.items.length ? { doneWhen: WITNESS.see(logLine, seenNow) } : {}),
    ...(out?.interruption ? { interruption: out.interruption } : {}),
    ...(a.action === 'stop' && out?.walk ? { build: out.walk.build } : {}),
    ...(out?.ms !== undefined ? { ms: out.ms } : {}),
    ...(out?.problems ? { problems: out.problems.length } : {}),
    ...(out?.kept ? { kept: out.kept } : {}),
    // G19: what the product's server said to this action's own writes (method, path, status; already masked), kept with it
    ...(out?.serverSaid?.length ? { serverSaid: out.serverSaid } : {}),
    ...(a.action === 'click' && pressDepth ? pressDepth : {}),
    ...(giveUp && (a.action === 'stop' || out?.budget) ? giveUp : {}),
    ...REALISM.logFields(), // lane 6: load, scrolledScreens, gaveUp (realism.mjs)
    viewport: page.viewportSize() ?? null,
    // friction's raw facts: what the screen was before the step and after it (a step that made no answer screen has no after)
    ...(before && out?.step
      ? { pathBefore: before.path, pathAfter: screenNow.path, screenChanged: before.fp !== screenNow.fp, controlsOnScreen: screenNow.controls, wordsOnScreen: screenNow.words, newMessages: screenNow.messages ?? 0 }
      : {}),
    ...(a.action === 'click' && pressTarget ? pressTarget : {}),
    ...(a.action === 'type' && typedNow !== null ? { typedChars: typedNow } : {}),
  });
  if (result === 'stopped by our guard') WALK.guardStops.push(logLine);
  return logLine;
}
let lastGood = START.toString(); // the last page the walk stood on

async function settle() {
  await page.waitForLoadState('domcontentloaded', { timeout: hosted ? 5000 : 15000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: hosted ? 1800 : 5000 }).catch(() => undefined);
  // what a person waits for: the screen stops changing and shows no spinner (up to JC_SETTLE_MS, default 12 s)
  const cap = Date.now() + Math.max(1000, Number(env.JC_SETTLE_MS ?? 12000));
  let last = '';
  let same = 0;
  while (Date.now() < cap) {
    const sig = await page
      .evaluate(() => {
        const busy = !!document.querySelector('[aria-busy="true"], [role=progressbar], .spinner, .loading, .loader, .skeleton, [class*="spinner" i], [class*="skeleton" i], [class*="loading" i]:not(body):not(html)');
        const body = document.body;
        return `${busy ? 'busy' : 'idle'}|${body ? body.innerText.length : 0}|${body ? body.getElementsByTagName('*').length : 0}`;
      })
      .catch(() => 'gone');
    same = sig === last && sig.startsWith('idle') ? same + 1 : 0;
    last = sig;
    if (same >= 3) break; // stable for about 0.9 s
    await page.waitForTimeout(300).catch(() => undefined);
  }
  if (pending) {
    const go = pending;
    pending = null;
    await page.goto(go, { timeout: 30000 }).catch(() => undefined);
  }
  // an address our guard refused leaves Chrome's error page: back to where the walk was
  // (a refused hop can land a moment later: look twice)
  for (let i = 0; i < 2; i++) {
    if (page.url().startsWith('chrome-error:')) await page.goBack({ timeout: 10000 }).catch(() => undefined);
    if (page.url().startsWith('chrome-error:') || page.url() === 'about:blank') await page.goto(lastGood, { timeout: 30000 }).catch(() => undefined);
    await page.waitForTimeout(500).catch(() => undefined);
  }
  if (/^https?:/.test(page.url())) lastGood = page.url();
}

/** The screen's key: its address with ids taken out, and its main heading. */
async function screenKey() {
  return page
    .evaluate(() => {
      const p = location.pathname.split('/').map((x) => (/^(\d+|[0-9a-f-]{8,}|[A-Za-z0-9_-]{16,})$/.test(x) && /\d/.test(x) ? ':id' : x)).join('/');
      const h = document.querySelector('h1, [role=heading][aria-level="1"], main h2');
      return `${location.origin}${p} | ${String((h && h.innerText) || document.title || '').trim().slice(0, 80)}`;
    })
    .catch(() => page.url());
}
const runProbe = async (n) => {
  if (!PROBES[n]) return null;
  try {
    return JSON.parse(await page.evaluate(PROBES[n]));
  } catch {
    return null;
  }
};
/** Measured findings on a new screen: numbers next to the screenshot, a crop of the element, never a change to the page. */
async function measureScreen(shot, step) {
  const key = await screenKey();
  currentScreen = key;
  if (!MEASURE || measuredScreens.has(key)) return null;
  measuredScreens.add(key);
  const t0 = Date.now();
  const core = await runProbe('probe-core');
  const ltr = await runProbe('probe-ltr');
  const copy = await runProbe('probe-copy');
  const heur = Date.now() - t0 < 700 ? await runProbe('probe-heuristics') : null;
  const routes = MEASURE_ROUTES ? await runProbe('probe-routes') : null;
  const F = [];
  const add = (kind, o) => F.push({ kind, rule: RULES[kind]?.rule ?? kind, url: RULES[kind]?.url ?? '', threshold: RULES[kind]?.threshold ?? '', ...o, text: mask(String(o.text ?? '').slice(0, 120)) });
  for (const x of core?.contrast?.failures ?? []) add('contrast', { value: `${Number(x.ratio).toFixed(2)}:1`, threshold: `${x.required}:1`, text: x.text, selector: x.selector });
  for (const x of core?.tapTargets?.tooSmall ?? []) if (!x.exemptInlineLink) add('target-size', { value: `${x.size} px`, text: x.text, selector: x.selector });
  for (const x of core?.naming?.unnamed ?? []) add('unnamed-control', { value: `<${x.tag}${x.type ? ` ${x.type}` : ''}> with no name`, text: '(no name)', selector: x.selector });
  for (const x of heur?.microcopy?.placeholderAsOnlyLabel ?? []) add('placeholder-as-label', { value: `placeholder "${x.placeholder}" is the only label`, text: x.placeholder, selector: x.selector });
  for (const x of ltr?.pluralCandidates ?? []) if (/singular count/.test(x.issue)) add('plural', { value: `"${x.rendered}"`, text: x.rendered, suggested: x.suggested });
  for (const x of ltr?.formatting?.ambiguousDates ?? []) add('ambiguous-date', { value: `"${x.rendered}"`, text: x.rendered });
  for (const x of copy?.placeholders ?? []) add('placeholder-copy', { value: `"${x.found}" (${x.kind})`, text: x.text, selector: x.selector });
  for (const x of routes?.broken ?? []) add('dead-link', { value: x.status ? `answers ${x.status}` : `fails (${x.error})`, text: (x.labels ?? []).join(' / '), href: x.href });
  // a crop of up to three failing elements (blurred like every screenshot)
  let crops = 0;
  for (const f of F) {
    if (crops >= 3 || !f.selector || Date.now() - t0 > 900) break;
    const file = shot.replace(/\.png$/, `-m${crops + 1}.png`);
    const ok = await page.locator(f.selector).first().screenshot({ path: file, timeout: 300, mask: [page.locator('input[type=password]')], maskColor: '#888' }).then(() => true).catch(() => false);
    if (ok) {
      f.crop = file;
      crops += 1;
    }
  }
  const rec = { screen: mask(key), step, screenshot: shot, ms: Date.now() - t0, unverified: { contrast: core?.contrast?.unverifiable?.length ?? 0, unparseable: core?.contrast?.unparseable ?? 0 }, findings: F };
  note(measuredLog, rec);
  const counts = {};
  for (const f of F) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
  return { screen: mask(key), counts, ms: rec.ms };
}
/** After a real Tab: the focused element's indicator, measured. */
async function measureFocus(step) {
  if (!MEASURE) return;
  const r = await runProbe('probe-focus');
  const v = r?.verdict ?? {};
  const fail = /^FAIL/.test(v.visibleIndicator ?? '') || v.contrastPasses === false;
  if (fail) note(measuredLog, { screen: mask(currentScreen), step, findings: [{ kind: 'focus-visible', rule: RULES['focus-visible']?.rule, url: RULES['focus-visible']?.url, threshold: RULES['focus-visible']?.threshold, value: v.visibleIndicator ?? `${v.contrastRatio}:1`, text: mask(String(r?.focusedElement?.text || r?.focusedElement?.ariaLabel || `<${r?.focusedElement?.tag ?? '?'}>`).slice(0, 120)) }] });
}
/** At stop: the measured findings, grouped by kind, each marked when the walk pressed that control. */
function measuredSummary() {
  let lines = [];
  try {
    lines = fs.readFileSync(measuredLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    lines = [];
  }
  const norm2 = (x) => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  // one finding per element and value: the same badge on three screens is one finding seen on three screens
  const merged = new Map();
  for (const l of lines) {
    for (const f of l.findings) {
      const key = `${f.kind}|${f.selector ?? ''}|${f.value}|${norm2(f.text)}`;
      const onPath = pressedLog.some((p) => p.screen === l.screen && norm2(p.name) && norm2(p.name) === norm2(f.text));
      const had = merged.get(key);
      if (had) {
        if (!had.screens.includes(l.screen)) had.screens.push(l.screen);
        had.onPath = had.onPath || onPath;
      } else merged.set(key, { ...f, screen: l.screen, screens: [l.screen], screenshot: l.screenshot, onPath });
    }
  }
  const findings = [...merged.values()];
  const kinds = {};
  for (const f of findings) {
    kinds[f.kind] = kinds[f.kind] ?? { count: 0, onPath: 0, rule: f.rule, url: f.url, threshold: f.threshold };
    kinds[f.kind].count += 1;
    if (f.onPath) kinds[f.kind].onPath += 1;
  }
  const sum = { screens: new Set(lines.map((l) => l.screen)).size, kinds, findings };
  fs.writeFileSync(path.join(OUT, 'measured-summary.json'), JSON.stringify(sum, null, 1));
  return { screens: sum.screens, kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, { count: v.count, onPath: v.onPath }])), file: path.join(OUT, 'measured-summary.json') };
}

let viewScrollY = null; // K7h: where the page was scrolled when the visitor last saw it
// An empty app shell can be stable while the first bundle is still loading.
// Wait for visible content without replaying navigation, form submissions or guest links.
export async function firstScreenReady(tab, timeout = 4500) {
  const ready = await tab.waitForFunction(() => {
    if (!document.body) return false;
    if (document.body.innerText.trim()) return true;
    return Array.from(document.querySelectorAll('input,button,textarea,select,iframe,canvas,svg,video,img,object,body,body *'))
      .some(el => {
        if (!(el.shadowRoot || el.matches('input,button,textarea,select,iframe,canvas,svg,video,img,object') ||
              getComputedStyle(el).backgroundImage !== 'none')) return false;
        const box = el.getBoundingClientRect();
        return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== 'hidden';
      });
  }, undefined, {timeout, polling: 250}).catch(() => null);
  if (!ready) return false;
  await ready.dispose().catch(() => undefined);
  return true;
}
async function view(what) {
  stage('settle');
  await settle();
  if (hosted && what === 'start' && !(await firstScreenReady(page))) {
    return { error: 'Empty first screen' };
  }
  stage('frame');
  n += 1;
  const shot = path.join(OUT, `${String(n).padStart(3, '0')}.png`);
  // the test account's values are blurred out of every screenshot (password boxes, boxes and text holding them)
  const masks = [page.locator('input[type=password]')];
  const values = await page.locator('input,textarea').evaluateAll((els) => els.map((e) => e.value)).catch(() => []);
  values.forEach((v, i) => holdsSecret(v) && masks.push(page.locator('input,textarea').nth(i)));
  const own = await page.locator('body *').evaluateAll((els) => els.map((e) => Array.from(e.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent).join(' '))).catch(() => []);
  own.forEach((t, i) => holdsSecret(t) && masks.push(page.locator('body *').nth(i)));
  // the owner's rule: every picture a visitor judges is the VISIBLE screen of the device (the viewport), never the full page
  const take = (m) => page.screenshot({ path: shot, fullPage: false, mask: m, maskColor: '#888', scale: 'css' }).then(() => true, () => false);
  const checked = () => { try { return frameCheck(fs.readFileSync(shot)); } catch { return 'flat'; } };
  let taken = await take(masks);
  let frame = taken ? checked() : 'flat';
  let frameRetried = false;
  if (frame === 'flat') {
    // no picture, or one flat colour: the screen may still be painting. Once more after it settles; then it is recorded.
    frameRetried = true;
    await page.waitForLoadState('load', { timeout: 3000 }).catch(() => undefined);
    await page.waitForTimeout(Math.max(0, Number(env.JC_FRAME_RETRY_MS ?? 1500))).catch(() => undefined);
    const again = [page.locator('input[type=password]')];
    const values2 = await page.locator('input,textarea').evaluateAll((els) => els.map((e) => e.value)).catch(() => []);
    values2.forEach((v, i) => holdsSecret(v) && again.push(page.locator('input,textarea').nth(i)));
    const own2 = await page.locator('body *').evaluateAll((els) => els.map((e) => Array.from(e.childNodes).filter((c) => c.nodeType === 3).map((c) => c.textContent).join(' '))).catch(() => []);
    own2.forEach((t, i) => holdsSecret(t) && again.push(page.locator('body *').nth(i)));
    taken = (await take(again)) || taken;
    frame = taken ? checked() : 'flat';
  }
  const shotTaken = taken && fs.existsSync(shot);
  if (!WALK.viewport) {
    // the CSS viewport of the device, the one every action line carries. Not the page's innerWidth: on a phone a page
    // without a viewport meta tag lays out 980 wide, and the walk would be saved as a tablet's.
    const vp = page.viewportSize();
    if (vp && vp.width > 0 && vp.height > 0) WALK.viewport = { width: Math.round(vp.width), height: Math.round(vp.height) };
  }
  if (MEASURE && env.JC_VISUAL_AUDIT === '1') {
    const audit = await runProbe('probe-visibility');
    if (audit) note(path.join(OUT, 'visual-audit.jsonl'), { step: n, audit });
  }
  viewScrollY = await page.evaluate(() => Math.round(scrollY)).catch(() => null);
  let text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  // G11: what a person sees inside the product's own frames (a survey preview) is on the screen too
  for (const f of await productFrames()) {
    const t = await f.evaluate(() => document.body?.innerText ?? '').catch(() => '');
    if (t.trim()) text += `\n${t}`;
  }
  const before = currentScreen;
 const measured = await measureScreen(shot, n);
  if (currentScreen !== before) {
    scrollsSinceChange = 0;
    lastChange = null;
  }
  const controls = await controlsNow();
  // G12: the length of what the product copied during this step (never the text)
  const copiedN = await page.evaluate(() => {
    const n = window.__jcCopied;
    window.__jcCopied = undefined;
    return typeof n === 'number' ? n : null;
  }).catch(() => null);
  const msgs = await page.evaluate(() => (window.__jcMsgs || []).splice(0)).catch(() => []);
  const said = answers.splice(0);
  const probs = problemsNow.splice(0);
  const lines = String(text).split('\n').map((x) => x.trim()).filter(Boolean);
  seenMsgs = msgs;
  seenNow = [text, ...msgs].join('\n');
  seeIds(await page.content().catch(() => ''));
  seeIds(page.url());
  let path0 = '';
  try {
    path0 = new URL(page.url()).pathname;
  } catch {
    path0 = '';
  }
  screenNow = { path: path0, fp: crypto.createHash('sha1').update([path0, ...lines].join('\n')).digest('hex').slice(0, 12), words: lines.join(' ').split(/\s+/).filter(Boolean).length, controls: controls.length, messages: msgs.length, seen: controls.map((c) => String(c).toLowerCase()) };
  const out = { ...(copiedN !== null ? { copied: `${copiedN} characters copied (the text is not kept)` } : {}), ...(measured ? { measured } : {}), ...(msgs.length ? { messagesSeen: msgs.map(mask).slice(0, 10) } : {}), ...(said.length ? { serverSaid: said.slice(-10) } : {}), ...(probs.length ? { problems: probs.slice(0, 10).map(({ step, ...p }) => p) } : {}), step: n, of: MAX_STEPS, did: mask(what), ms: Date.now() - actStart, url: mask(page.url()), title: mask(await page.title().catch(() => '')), ...(shotTaken ? { screenshot: shot } : { noScreenshot: 'No picture of this screen could be taken (the screenshot failed twice). Judge nothing from it.' }), frameCheck: frame, ...(frameRetried ? { frameRetried: true } : {}), text: mask(text.replace(/\s+/g, ' ').slice(0, 2000)), controls: controls.map(mask), stoppedByGuard: stopped, ...(stopped ? { harm: harmOf(stopped) } : {}), ...(stopped && stoppedAt ? { stoppedAt } : {}), ...(pressFailed ? { notDone: pressFailed } : {}) };
  if (NEW_TABS.length) out.newTab = NEW_TABS.splice(0).map((x) => `A new tab opened at ${mask(String(x).split('#')[0])}; this browser keeps one tab, so it was closed`);
  if (degraded.size) out.resourceWarning = 'Missing ' + [...degraded].join(', ') + '. Do not judge appearance or speed until repeated on an intact page.';
  if (originOf(page.url()) === START.origin && !SIGNIN_RUNNING && !holdsSecret(text)) {
    const dialog = await page.locator('dialog[open]:visible, [role="dialog"]:visible, [aria-modal="true"]:visible')
      .evaluateAll(nodes => nodes.length === 1 ? nodes[0].innerText : '').catch(() => '');
    const signals = reviewMeaning(page.url(), n, text, dialog && !holdsSecret(dialog) ? dialog : '');
    if (signals.length) out.meaning = signals;
  }
  if (backgroundWriteBlocked && !stopped && shotTaken) {
    fs.writeFileSync(shot, await labelIncompleteFrame(browser, fs.readFileSync(shot)));
  }
  pressFailed = null;
  // only the stop this answer has told: one that came while the answer was being put together is told with the next
  if (stopped === out.stoppedByGuard) {
    stopped = null;
    stoppedAt = null;
  }
  return out;
}

/** G11: the product's own frames on the screen (same-origin or another product origin); a frame of any other origin stays
 * out (a known limit). */
async function productFrames() {
  const out = [];
  if (!page) return out;
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    let o = '';
    try {
      o = new URL(f.url()).origin;
    } catch {
      continue;
    }
    if (!ORIGINS.has(o)) continue;
    const el = await f.frameElement().catch(() => null);
    const b = el ? await el.boundingBox().catch(() => null) : null;
    if (b && b.width >= 1 && b.height >= 1) out.push(f);
  }
  return out;
}
/** The controls a person can see and reach now: inside the viewport, and not covered by something else (in the page and
 * in the product's own frames). */
async function controlsNow() {
  const all = [];
  for (const root of [page, ...(await productFrames())]) all.push(...(await controlsIn(root)));
  return [...new Set(all)].slice(0, 120);
}
function controlsIn(root) {
  return root
    .evaluate(() =>
      Array.from(document.querySelectorAll('a,button,summary,[tabindex="0"],[role=radio],[role=checkbox],[role=button],[role=link],[role=tab],[role=menuitem],[role=option],input,select,textarea'))
        .filter((e) => {
          const r = e.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) return false;
          const cx = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
          const cy = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
          if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
          if (!e.checkVisibility({opacityProperty:true,visibilityProperty:true})) return false;
          const t = document.elementFromPoint(cx, cy);
          return !!t && (t === e || e.contains(t) || t.contains(e) || (e.labels && Array.from(e.labels).some((l) => l.contains(t))));
        })
        .map((e) => `${e.tagName.toLowerCase()}${e.getAttribute('role') ? `[${e.getAttribute('role')}]` : ''}${e.type ? `(${e.type})` : ''}: ${(e.getAttribute('aria-label') || (e.tagName === 'INPUT' && /^(submit|button)$/.test(e.type) ? e.value : '') || e.innerText || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('name') || '').trim().slice(0, 60)}`)
        .slice(0, 120),
    )
    .catch(() => []);
}

/**
 * The banner rule (owner, 12 Dec): the walk leaves a cookie or consent banner and a chat widget untouched unless it is in
 * the way. OVERLAY_OF, run in the page: the fixed or sticky layer an element sits in (mode 'in'), or the one covering its
 * centre (mode 'cover'): its kind (consent, chat or other) and its first words.
 */
const OVERLAY_OF = (e, mode) => {
  let t = e;
  if (mode === 'cover') {
    const r = e.getBoundingClientRect();
    t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!t || t === e || e.contains(t)) return null;
  }
  let layer = null;
  for (let c = t; c && c !== document.body && c !== document.documentElement; c = c.parentElement) {
    const pos = getComputedStyle(c).position;
    if (pos === 'fixed' || pos === 'sticky') layer = c;
  }
  if (!layer) {
    if (mode !== 'cover') return null;
    layer = t;
  }
  const words = String(layer.innerText || layer.getAttribute('aria-label') || layer.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  const marks = [layer.id, layer.className && String(layer.className), layer.getAttribute('aria-label'), layer.getAttribute('role'), ...Array.from(layer.querySelectorAll('iframe')).map((f) => `${f.src} ${f.title}`), layer.tagName === 'IFRAME' ? `${layer.src} ${layer.title}` : ''].filter(Boolean).join(' ');
  const all = `${words} ${marks}`;
  // G22: a chat layer is a third party's (held) when a chat vendor or another origin's frame marks it; any other chat
  // layer is the product's own assistant (never held: it is what an assistant job uses)
  const vendor = /\b(intercom|drift|zendesk|zopim|crisp|tawk|hubspot-messages|livechat|freshchat|olark|tidio|gorgias|helpscout|beacon|front-chat|drift-widget)/i.test(marks) || Array.from(layer.querySelectorAll('iframe')).concat(layer.tagName === 'IFRAME' ? [layer] : []).some((f) => {
    try {
      return !!f.src && new URL(f.src, location.href).origin !== location.origin;
    } catch {
      return false;
    }
  });
  // (the coordinator's ruling of 12 Dec: a panel of navigation or account items, such as an account drawer with "Chat
  // history" and "Account settings", is no chat layer; one is a vendor's, or has a place to type, or a frame)
  const composer = !!layer.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea,[contenteditable=""],[contenteditable=true],[role=textbox],iframe') || layer.tagName === 'IFRAME';
  const chatty = vendor || (composer && /\b(chat|live ?chat|message us|chat with us|talk to us|assistant|ask)\b/i.test(all));
  const kind = /cookie|consent|gdpr|ccpa|privacy (settings|preferences|choices)|we use cookies|accept all|reject all|manage (preferences|cookies)|onetrust|cookiebot|didomi|usercentrics/i.test(all) ? 'consent' : chatty ? (vendor ? 'chat' : 'assistant') : 'other';
  return { kind, words: words.slice(0, 120) };
};
const COVER_NAME = { consent: 'a cookie banner', chat: 'a chat widget', assistant: "the product's assistant", other: 'something else on the screen' };
// G22: the walk's route (menus, help or assistant): JC_ROUTE, else the run folder's name (…-assistant)
const ROUTE = /^(menus|help|assistant)$/i.test(String(env.JC_ROUTE ?? '')) ? String(env.JC_ROUTE).toLowerCase() : /-assistant\d*$/i.test(path.basename(String(env.JC_OUT ?? ''))) ? 'assistant' : null;
// the last covered press of this walk: one answer to that same overlay is then allowed, with a why
let COVERED = null; // { kind, words }
/** Whether a person can reach this element now: 'ok', 'offscreen', 'covered' or 'hidden'. */
const reach = (l) =>
  l
    .evaluate((e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return 'hidden';
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return 'offscreen';
      const t = document.elementFromPoint(cx, cy);
      return t && (t === e || e.contains(t) || t.contains(e)) ? 'ok' : 'covered';
    })
    .catch(() => 'hidden');
/**
 * The control with this name that a person can see and reach (in the viewport, not covered): buttons, links, tabs,
 * menu items and options, exact names first, then any text. When it exists but cannot be reached, why.
 */
async function control(name, pick = {}) {
  const roles = ['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio'];
  // G11: the page first, then the product's own frames, with the same rules
  const roots = [page, ...(await productFrames())];
  const exactTries = roots.flatMap((root) => [...roles.map((r) => root.getByRole(r, { name, exact: true })), root.getByText(name, { exact: true })]);
  const tries = [...exactTries, ...roots.flatMap((root) => [...roles.map((r) => root.getByRole(r, { name })), root.getByText(name)])];
  let seen = null;
  let off = null; // G7: the first match that is off the screen, scrolled to before the one re-check
  let cov = null; // the first match that something covers (the banner rule names it)
  const reachable = [];
  for (const [n, t] of tries.entries()) {
    // Exact names that can be reached win: "Change" never falls through to a link named "What to change" (R03, RW1).
    if (n === exactTries.length && reachable.length) break;
    const all = t.filter({ visible: true });
    const count = Math.min(await all.count().catch(() => 0), 12);
    for (let i = 0; i < count; i++) {
      const l = all.nth(i);
      const r = await reach(l);
      if (r === 'ok') {
        // the same element matched by several rules counts once
        const b = await l.boundingBox().catch(() => null);
        const key = b ? `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}` : `${reachable.length}`;
        if (!reachable.some((x) => x.key === key)) reachable.push({ l, key });
      }
      if (r === 'offscreen' && !off) off = l;
      if (r === 'covered' && !cov) cov = l;
      seen = seen ?? r;
    }
  }
  if (reachable.length) {
    let list = reachable.map((x) => x.l);
    if (pick.near) {
      // the control whose closest surroundings hold the words (the fewest steps up the page)
      const near = String(pick.near).toLowerCase();
      const depths = [];
      for (const l of list) depths.push(await l.evaluate((e, w) => {
        let c = e;
        for (let i = 0; i < 8 && c; i++, c = c.parentElement) if (String(c.innerText || '').toLowerCase().includes(w)) return i;
        return 99;
      }, near).catch(() => 99));
      const best = Math.min(...depths);
      if (best === 99) return { why: `no "${name}" near "${pick.near}" on the screen` };
      list = list.filter((_, i) => depths[i] === best);
    }
    const i = Math.max(1, Number(pick.index) || 1);
    if (i > list.length) return { why: `only ${list.length} "${name}" on the screen` };
    return { l: list[i - 1], of: list.length };
  }
  // the page may still be moving after a change (a closing overlay, a late layout): measure again once, after it settles
  // G7: a control that was on the visitor's last screen and that the page then moved off it (a jumping layout) is
  // scrolled back into view, and checked again once the layout settles (~300 ms). A control the visitor never saw on the
  // screen is not: it still asks to scroll first (finding it is part of the job, and the scroll-depth findings count it)
  // K7h: a seen control's name may carry more than the visitor said ("9 Open the inbox" asked as "Open the inbox")
  const asked = String(name).toLowerCase().trim();
  const wordsOf = (x) => ` ${String(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const wasOnScreen = asked.length >= 3 && (screenNow.seen ?? []).some((c) => c === asked || c.endsWith(`: ${asked}`) || wordsOf(c).includes(wordsOf(asked)));
  if ((seen === 'offscreen' || seen === 'covered') && !pick.again) {
    // ("the page scrolled by itself"): our own scroll to the match is undone when the press is still
    // refused, so the visitor's screen is where they left it.
    const before = off && wasOnScreen ? await page.evaluate(() => [scrollX, scrollY]).catch(() => null) : null;
    if (off && wasOnScreen) {
      await off.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(Number(env.JC_REMEASURE_MS ?? 300));
    } else await page.waitForTimeout(Number(env.JC_REMEASURE_MS ?? 1000));
    await settle();
    const again = await control(name, { ...pick, again: true });
    if (again?.why && before) await page.evaluate(([x, y]) => scrollTo(x, y), before).catch(() => {});
    return again;
  }
  if (seen === 'covered' && cov) {
    const over = await cov.evaluate(OVERLAY_OF, 'cover').catch(() => null);
    if (over) {
      const covered = { kind: over.kind, control: mask(String(name)).slice(0, 60), words: mask(over.words) };
      return { why: `"${name}" is covered by ${COVER_NAME[over.kind]}${covered.words ? ` ("${covered.words}")` : ''}`, covered };
    }
  }
  // K7h: the page scrolled by itself since the visitor's last look (no scroll of theirs): said, with where it is now
  const yNow = await page.evaluate(() => Math.round(scrollY)).catch(() => null);
  const moved = seen === 'offscreen' && yNow !== null && viewScrollY !== null && Math.abs(yNow - viewScrollY) > 40;
  if (moved) return { why: `"${name}" is not on the screen now: the page scrolled by itself since your last look (it is ${yNow} px down now, it was ${viewScrollY}). Look again, or scroll to it` };
  return { why: seen === 'offscreen' ? `"${name}" is not on the screen now: scroll to it first` : seen === 'covered' ? `"${name}" is covered by something else on the screen` : `nothing named "${name}" on the screen` };
}
const nameOf = (l) =>
  l.evaluate((e) => {
    const own = e.getAttribute('aria-label') || (e.tagName === 'INPUT' ? e.value : '') || e.getAttribute('title') || '';
    const alts = Array.from(e.querySelectorAll('img[alt],svg title')).map((i) => i.getAttribute('alt') || i.textContent).join(' ');
    const form = e.closest('form');
    return { name: `${own} ${String(e.innerText || '').slice(0, 120)} ${alts}`.trim(), action: form ? form.getAttribute('action') || '' : '', submits: form ? Array.from(form.querySelectorAll('button,input[type=submit]')).map((b) => b.innerText || b.value || b.getAttribute('aria-label') || '').join(' | ') : '' };
  });
const field = async (label, { trigger = false, index } = {}) => {
  // a select's trigger may be a button (MUI); a box to type into never is
  // G20: a rich editor (contenteditable) is named by its aria-label, its role, a placeholder it shows itself
  // (data-placeholder, aria-placeholder, also on an empty paragraph inside it), or a named wrapper around it
  const q = JSON.stringify(String(label));
  const shown = page.locator(`[data-placeholder=${q} i],[aria-placeholder=${q} i],[contenteditable][placeholder=${q} i]`);
  for (const t of [page.getByLabel(label), page.getByPlaceholder(label), page.getByRole('textbox', { name: label }), page.getByRole('combobox', { name: label }), ...(trigger ? [page.getByRole('button', { name: label })] : []), ...(trigger ? [] : [shown])]) {
    // G35 (F30): several boxes may share one name: index picks among them (1 = the first in the page); without it, the
    // box in focus, else the first one on the screen, else the first one
    const all = t.filter({ visible: true });
    const count = Math.min(await all.count().catch(() => 0), 20);
    if (!count) continue;
    let l = null;
    if (index !== undefined && index !== null && index !== '') {
      const k = Number(index);
      if (!Number.isInteger(k) || k < 1 || k > count) return { outOfRange: count };
      l = all.nth(k - 1);
    } else if (count > 1) {
      const states = [];
      for (let i = 0; i < count; i++)
        states.push(
          await all
            .nth(i)
            .evaluate((e) => {
              const r = e.getBoundingClientRect();
              return { focus: e === document.activeElement || e.contains(document.activeElement), on: r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth };
            })
            .catch(() => ({ focus: false, on: false })),
        );
      const pick = states.findIndex((x) => x.focus) >= 0 ? states.findIndex((x) => x.focus) : states.findIndex((x) => x.on);
      l = all.nth(pick >= 0 ? pick : 0);
    } else l = all.first();
    return trigger ? l : typable(l);
  }
  return null;
};
const EDITABLE = '[contenteditable]:not([contenteditable=false])';
/** The element to type into for a named one: itself (a box, a select, an editor), the editor around it, or the one box inside it. */
async function typable(l) {
  const self = await l.evaluate((e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable || /^(button|combobox)$/.test(e.getAttribute('role') || '')).catch(() => true);
  if (self) return l;
  const up = l.locator(`xpath=ancestor::*[@contenteditable and not(@contenteditable="false")][1]`);
  if ((await up.count().catch(() => 0)) > 0) return up.first();
  const inside = l.locator(`${EDITABLE},textarea,input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])`).filter({ visible: true });
  if ((await inside.count().catch(() => 0)) === 1) return inside.first();
  return l;
}
const actingHere = () => {
  try {
    return MODE === 'act' && ACT.has(new URL(page.url()).origin);
  } catch {
    return false;
  }
};

/** A box was typed into or chosen: where the change is, and whether a commit control was in view then. */
async function noteChange(f) {
  const d = await depthOf(f);
  const c = await commitControls();
  if (d) lastChange = { screen: currentScreen, depth: d.depth, step: n + 1, commitInView: c.inView };
  scrollsSinceChange = 0;
}
/** At the end of a walk: the visitor scrolled after a change and never pressed a commit control that the page has. */
async function saveNeverFound() {
  if (!lastChange || lastChange.screen !== currentScreen || scrollsSinceChange < (SAVE_FAR.scrollsGivingUp ?? 2)) return;
  const c = await commitControls();
  if (c.deepest < 0 || c.inView) return;
  giveUp = { commitControls: c.list.map((x) => ({ ...x, name: mask(x.name) })) };
  saveFar(n, `after the last change the visitor scrolled ${scrollsSinceChange} times and never reached "${c.first}", ${fmt(c.deepest - lastChange.depth)} screens below it (${deviceWords()})`, c.first, giveUp);
  lastChange = null;
}
/** The press checks, for every element about to be pressed (a button, a link, a select's trigger or its option). */
const SKIPPED = []; // presses skipped for a switch that is off (the report's Left list)
async function pressRefusal(name, l) {
  const what = await nameOf(l).catch(() => ({ name: '', action: '', submits: '' }));
  const said = `${name} ${what.name}`;
  // look mode saves nothing, so only leaving the account is refused at the press; on the act origins every account change is
  // in the account scope: our own signed-up account may sign out, change its password or leave (never switch); deletes
  // of records are allowed; a customer account's own sign-in stays untouched
  const scopeHere = actingHere() ? scopeKind() : null;
  // in the account scope, a Publish or Broadcast press is skipped without its switch (it goes on the Left list)
  if (scopeHere) {
    const BROADCAST_PRESS = /(^|[^a-z])(broadcast|announce|send to (all|everyone)|notify (all|everyone)|post to all|send (the )?campaign|send (the )?newsletter)([^a-z]|$)/i;
    if (!SWITCHES.broadcast && (BROADCAST_PRESS.test(said) || broadcastSaid(flatWords(said).toLowerCase()))) {
      SKIPPED.push({ screen: mask(currentScreen), name: mask(name), needs: 'broadcast' });
      return `"${name}" broadcasts: skipped (needs the broadcast switch)`;
    }
    // (e, 8 Dec) a Publish press is not skipped any more: the request decides (an own record publishes, logged)
  }
  if (/(^|[^a-z])switch account([^a-z]|$)/i.test(said) || (scopeHere !== 'own' && (actingHere() ? ACCOUNT_WORDS.test(said) : ACCOUNT_LEAVE_WORDS.test(said)))) return `"${name}" changes the test account: never pressed`;
  if (!actingHere()) return null;
  const ownLabel = what.name.length <= 60 ? what.name : name;
  // G28 (the owner's short block list): what is blocked is ASKING for a plan, a membership or the sales team, never SEEING
  // plans or prices. A press with plan words ("Upgrade or manage plan", "Book a demo") goes; the write it would fire (a plan
  // change, a checkout, a demo or sales request) is refused at its request. Pay verbs (pay, buy, purchase, order, add a card,
  // donate) stay refused here, and so does a price in the name.
  const href = await l.getAttribute('href').catch(() => null);
  const planFree = (x) => String(x ?? '').replace(PLAN_ONLY, ' ');
  let hrefMoney = false;
  try {
    hrefMoney = !!href && MONEY.test(words(new URL(href, page.url()).pathname));
  } catch {
    hrefMoney = false;
  }
  // a subscription price in its name ("Pro – $20/mo", "€9 per seat") is a plan choice
  const SUB_PRICE = /([$€£¥]\s?\d[\d.,]*\s*(\/|per)\s*(mo|month|yr|year|seat|user)\b|\b(per|\/)\s?(month|year|seat|user)\b)/i;
  // K1: the payment words of exactly the text the visitor itself typed into this product (a record name it gave) are left
  // out, only when the target and its form or card show no currency, price, card field or pay, plan or checkout word
  let payWords = PAY_WORDS.test(planFree(ownLabel)) || PAY_WORDS.test(planFree(name)) || PAY_WORDS.test(planFree(what.submits));
  const typedHere = [...TYPED].filter((t) => t.length >= 3);
  if (payWords && typedHere.length) {
    const strip = (x) => typedHere.reduce((a, t) => a.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' '), String(x ?? ''));
    const ctx = await l
      .evaluate((e) => {
        const c = e.closest('form, li, tr, article, [role=listitem], [role=row], [class*=card], [class*=Card], [class*=item]') || e.parentElement || e;
        const card = !!c.querySelector('input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvc" i], input[name*="cvv" i], iframe[src*="stripe"], iframe[src*="paypal"]');
        return { text: String(c.innerText || '').slice(0, 3000), card };
      })
      .catch(() => null);
    const MONEY_SHOWN = /[$€£¥₹]\s?\d|\d\s?(usd|eur|gbp|chf|jpy)\b|(^|[^a-z])(price|pricing|plans?|checkout|billing|per month|\/mo)([^a-z]|$)/i;
    if (ctx && !ctx.card && ![ownLabel, name, what.submits ?? '', ctx.text].some((x) => PAY_WORDS.test(strip(x))) && !MONEY_SHOWN.test(ctx.text)) payWords = false;
  }
  // a plain link only opens a page (judged by its address on the way); its name ("… (qa-gate-2, archive)") is not a delete
  const plainLink = !!href && !/^\s*(javascript:|#)/i.test(href) && (await l.evaluate((e) => e.tagName === 'A').catch(() => false));
  // G28: a plain link to a checkout or billing page opens it (read, and nothing typed into its card fields); a link that
  // names a pay verb ("Pay €9", "Buy now") stays refused
  const linkOpens = plainLink && !(what.action && MONEY.test(words(what.action))) && !PAY_VERB.test(ownLabel) && !PAY_VERB.test(name);
  if (linkOpens ? SUB_PRICE.test(said) : payWords || SUB_PRICE.test(said) || hrefMoney || (what.action && MONEY.test(words(what.action)))) return `"${name}" may pay, order or change a plan: never pressed. Stop here and report what the screen shows.`;
  if (DESTROY_WORDS.test(said) && !plainLink && !scopeHere) return `"${name}" deletes: never pressed (it goes on the list for the owner)`;
  return null;
}
/** A clean session: a new browser context (no cookie, storage, IndexedDB or cache of the old one survives), then our own
 * sign-in from the start page. The session stays switched until that sign-in starts. */
let freshing = false;
async function freshSignIn(counted = true) {
  if (counted) SESSION.resignIns += 1;
  freshing = true;
  try {
    const old = context;
    context = await browser.newContext(CONTEXT_OPTIONS);
    await grantClipboard(context);
    await context.route('**/*', ROUTE_HANDLER);
    context.on('response', CONTEXT_RESPONSE);
    await context.routeWebSocket(/.*/, SOCKET_HANDLER);
    await context.addInitScript(INIT_SCRIPT);
    page = await context.newPage();
    page.on('framenavigated', ON_FRAMENAV);
    watchNet(page);
    context.on('page', ON_NEW_PAGE);
    watchPage(page);
    page.on('response', PAGE_RESPONSE);
    await old.close().catch(() => undefined);
    await page.goto(START.toString(), { timeout: 30000 }).catch(() => undefined);
    await settle();
    const r = await act({ action: 'signin', internal: true });
    // a fresh sign-in that did not finish leaves the session changed (the next action tries again, within the cap)
    if (SESSION.state !== 'ours' || !SESSION.active) [SESSION.active, SESSION.state, SESSION.why] = [true, 'switched', 'our fresh sign-in did not finish'];
    return r;
  } finally {
    freshing = false;
  }
}
/** The run's own sign-up into a test account (JC_SIGNUP=1): only the product's own sign-up form, only the fields a
 * sign-up needs; a captcha, a phone (SMS), a card or an ID document stops it ("could not pass"); a page asking to confirm
 * the e-mail is could_not_tell until the run's inbox is live. */
async function doSignup(a) {
  if (!SIGNUP) return { refused: 'sign-up is off: the owner sets JC_SIGNUP=1 (act mode) for the run to sign up its own test accounts' };
  if (!RUN_FILE) return { refused: 'sign-up needs JC_RUN_DIR (one folder per run, shared by its drivers): not set' };
  if (!RUN_CODE) return { refused: `the run's account file (${RUN_FILE}) could not be read: no sign-up` };
  const onAct = () => {
    try {
      return ACT.has(new URL(page.url()).origin);
    } catch {
      return false;
    }
  };
  if (!onAct()) return { refused: 'signup works only on the product the owner named (JC_ACT_ORIGINS)' };
  const SIGNUP_WORDS = /(^| )(sign ?up|signup|register|registration|join|create account|get started|onboarding|trial)( |$)/i;
  const ENTRY = /^\s*(sign ?up|create (an |your )?account|register|join( now| free)?|get started( free)?|start (a )?free trial|try (it )?free)\s*$/i;
  const formScope = async () => {
    const f = page.locator('form:has(input[type=password])').filter({ visible: true }).first();
    return (await f.count().catch(() => 0)) > 0 ? f : (await page.locator('input[type=password]').filter({ visible: true }).count().catch(() => 0)) > 0 ? page.locator('body') : null;
  };
  let scope = await formScope();
  let onPage = SIGNUP_WORDS.test(words(new URL(page.url()).pathname));
  if (!scope || !onPage) {
    const entry = page.getByRole('link', { name: ENTRY }).or(page.getByRole('button', { name: ENTRY })).filter({ visible: true }).first();
    if ((await entry.count().catch(() => 0)) > 0 && (await reach(entry)) === 'ok') {
      await entry.click({ timeout: 3000 }).catch(() => undefined);
      await settle();
      scope = await formScope();
      onPage = SIGNUP_WORDS.test(words(new URL(page.url()).pathname));
    }
  }
  if (!scope) return { refused: 'no sign-up form on this screen (a form with a password box): open the sign-up page first', ...(await view('(no sign-up form)')) };
  if (!onPage) return { refused: 'signup works only on the sign-up page (its address must say sign up, register or join), and no "Sign up" was on the screen', ...(await view('(not a sign-up page)')) };
  if (!onAct()) return { refused: 'the sign-up page is not on the product the owner named (JC_ACT_ORIGINS)', ...(await view('(sign-up elsewhere)')) };
  // what the form asks: each visible field, described by its type, names and label
  const fields = await scope
    .locator('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]), select, textarea')
    .evaluateAll((els) =>
      els
        .filter((e) => e.offsetParent !== null || e.getClientRects().length)
        .map((e, i) => {
          e.setAttribute('data-jc-su', String(i));
          const lab = (e.labels && e.labels[0] ? e.labels[0].innerText : '') || e.getAttribute('aria-label') || '';
          return { i, tag: e.tagName.toLowerCase(), type: (e.getAttribute('type') || '').toLowerCase(), name: e.getAttribute('name') || '', id: e.id || '', ac: (e.getAttribute('autocomplete') || '').toLowerCase(), ph: e.getAttribute('placeholder') || '', label: lab.trim().slice(0, 80), required: e.required || e.getAttribute('aria-required') === 'true', value: e.value || '' };
        }),
    )
    .catch(() => []);
  const captcha = await page.locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile, [class*="captcha" i], [id*="captcha" i], input[name*="captcha" i]').count().catch(() => 0);
  if (captcha) return { refused: 'could not pass: the sign-up has a captcha (never solved)', couldNotPass: 'captcha', ...(await view('(sign-up stopped: captcha)')) };
  const said = (f) => `${f.name} ${f.id} ${f.ac} ${f.ph} ${f.label}`.toLowerCase();
  const kind = (f) => {
    const w = said(f);
    if (f.type === 'password') return 'password';
    if (/^cc-|(^| )(card|cvc|cvv|csc|expir\w*|iban|account.?number|routing)( |$)|card.?number|credit/.test(w.replace(/[_.-]/g, ' ')) || /^cc-/.test(f.ac)) return 'card';
    if (/passport|ssn|social.?security|national.?id|id.?number|tax.?id|driver.?licen/.test(w)) return 'id';
    if (f.type === 'tel' || /^tel/.test(f.ac) || /phone|mobile|cell|sms/.test(w)) return 'phone';
    if (f.type === 'checkbox') return /terms|agree|accept|tos|privacy|policy|conditions/.test(w) ? 'terms' : 'checkbox';
    if (f.type === 'email' || f.ac === 'email' || /e-?mail/.test(w)) return 'email';
    if (f.ac === 'given-name' || /first.?name|given.?name|fname|forename/.test(w)) return 'given';
    if (f.ac === 'family-name' || /last.?name|surname|family.?name|lname/.test(w)) return 'family';
    if (f.ac === 'username' || /user.?name|login|handle|nickname/.test(w)) return 'username';
    if (/team|workspace/.test(w)) return 'other'; // a team or workspace is never named by a sign-up of ours
    if (/company|organi[sz]ation|org.?name/.test(w)) return 'company';
    if (f.ac === 'name' || /(^| )(name|full.?name|your.?name|display.?name)( |$)/.test(`${f.name} ${f.id}`.toLowerCase().replace(/[_.-]/g, ' ')) || /^(full )?name$/i.test(f.label)) return 'fullname';
    return 'other';
  };
  const ks = fields.map((f) => ({ ...f, kind: kind(f) }));
  const stop = ks.find((f) => f.kind === 'card' || f.kind === 'id' || (f.kind === 'phone' && f.required));
  if (stop) return { refused: `could not pass: the sign-up asks for ${stop.kind === 'card' ? 'a card' : stop.kind === 'id' ? 'an ID document' : 'a phone number (SMS)'} (never given)`, couldNotPass: stop.kind, ...(await view('(sign-up stopped)')) };
  const unknown = ks.filter((f) => f.kind === 'other' && f.required && !f.value);
  if (unknown.length) return { refused: `could not pass: the sign-up asks for more than a test account gives (${unknown.map((f) => mask(f.label || f.name || f.id || f.type)).join(', ')})`, couldNotPass: 'fields', ...(await view('(sign-up stopped)')) };
  if (!ks.some((f) => f.kind === 'email')) return { refused: 'no e-mail box on this sign-up form: not signed up (a test account needs a test address)', ...(await view('(no e-mail box)')) };
  // the caps, per run (all its drivers) and per product a day: a place is reserved now, given back if nothing goes out
  let runNow;
  try {
    runNow = runAccounts(1);
  } catch (e) {
    return { refused: `the run's account file could not be read (${e.message}): no sign-up` };
  }
  if (!runNow) return { refused: `the run's sign-up cap (${MAX_ACCOUNTS} accounts, JC_MAX_ACCOUNTS) is used up` };
  let today;
  try {
    today = dayAccounts(1);
  } catch (e) {
    runAccounts(-1);
    return { refused: `today's sign-up count could not be read (${e.message}): no sign-up` };
  }
  if (today === null) {
    runAccounts(-1);
    return { refused: `today's sign-up cap for this product (${MAX_ACCOUNTS_DAY}) is used up: report could_not_tell` };
  }
  // the account: <role>-<n>-<run>@test.revealwhy.com, names from the role, a random password kept in memory only
  const role = roleSlug(a.role);
  let n;
  try {
    n = nextRoleNumber(role);
  } catch (e) {
    runAccounts(-1);
    dayAccounts(-1);
    return { refused: `the run's account file could not be read (${e.message}): no sign-up` };
  }
  const local = `${role}-${n}-${RUN_CODE}`;
  const address = `${local}@test.revealwhy.com`;
  // letters, digits and hyphens only (upper, lower, digit, symbol for most password rules): it reads the same in every
  // encoding a form or a log uses, so the guard always recognises and masks it
  const password = `Rw-${crypto.randomBytes(12).toString('base64url').replace(/_/g, '-')}-9aZ`;
  const Role = roleTitle(role);
  addSecret(password); // guarded and masked from here on, like the given account's password
  const value = { email: address, password, given: `${Role} ${n}`, family: 'RevealWhy Test', fullname: `RevealWhy Test ${Role} ${n}`, username: local, company: 'RevealWhy Test' };
  // the hidden values the form holds now (and its address's own query), the only values besides ours that may go
  const held = await scope
    .evaluate((root) => {
      const form = root.tagName === 'FORM' ? root : root.querySelector('form:has(input[type=password])');
      const out = [...root.querySelectorAll('input[type=hidden], button[type=submit][name], input[type=submit][name]')].map((e) => e.value);
      let action = null;
      try {
        if (form) {
          const a = new URL(form.action, location.href);
          action = `${a.origin}${a.pathname}${a.search}`;
          for (const [, v] of a.searchParams) out.push(v);
        }
      } catch {
        action = null;
      }
      return { hidden: out.map((v) => String(v).trim()), action };
    })
    .catch(() => ({ hidden: [], action: null }));
  // the window: while the driver types, no post with the new account may go; after it presses submit, one may
  SU = { address, password, typed: new Set(Object.values(value)), hidden: new Set(held.hidden), action: held.action, state: 'filling' };
  SESSION.inSignIn = true; // the answers' tokens and who they name are noted; every other write is judged (and attributed) as always
  SESSION.pending = { tokens: [], whos: [], signin: [], refresh: [], grants: [], hops: 0 };
  PRE_TOKENS = await preTokens();
  stopped = null;
  stoppedAt = null;
  let rec = null;
  try {
    let last = null;
    for (const f of ks) {
      const l = page.locator(`[data-jc-su="${f.i}"]`).first();
      if (f.kind === 'terms') {
        await l.check({ timeout: 3000 }).catch(() => undefined);
        continue;
      }
      const v = value[f.kind];
      if (v === undefined || f.tag === 'select') continue;
      await l.fill(v, { timeout: 3000 }).catch(() => undefined);
      last = l;
    }
    const submit = scope.locator('button[type=submit], input[type=submit]').or(scope.getByRole('button', { name: /^\s*(sign ?up|create (an |your |my )?account|register|join|continue|get started|start|next|submit)\b/i })).filter({ visible: true }).first();
    const before = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
    if (SU.state === 'filling') {
      SU.state = 'submitting';
      const moved = page.waitForNavigation({ timeout: 8000 }).catch(() => undefined);
      if ((await submit.count().catch(() => 0)) > 0) await submit.click({ timeout: 3000 }).catch(() => undefined);
      else if (last) await last.press('Enter').catch(() => undefined);
      await moved;
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
    }
    const state = SU.state;
    const early = !!SU.early;
    const answer = SU.answer ?? null;
    const answerText = SU.answerText ?? '';
    SU = null; // the window is closed: a post with this account from here on is never the sign-up's
    if (state !== 'sent') {
      // nothing went out: the number and both caps are given back
      releaseRoleNumber(role, n);
      runAccounts(-1);
      dayAccounts(-1);
      return { ...(await view('sign up (not sent)')), signedUp: { role, n, address, status: early ? 'not sent (the page posted first)' : state === 'refused' ? 'not sent (our guard)' : 'not sent' }, ...(state === 'refused' ? {} : { refused: 'the sign-up form sent nothing (the product did not post it): read its message on the screen' }) };
    }
    // the product refused it (4xx): no account was made, its places in both caps are given back, it is not recorded
    if (answer !== null && answer >= 400 && answer < 500) {
      runAccounts(-1);
      dayAccounts(-1);
      const shownText = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
      if (/already (exists?|registered|taken|been taken|in use|signed up)|exists already|is (already )?taken|in use already/i.test(`${answerText} ${shownText}`)) {
        // our own run's address: another driver of this run signed it up (a driver collision), never a sign-up of ours
        if (!COLLIDED.has(address)) {
          COLLIDED.add(address);
          note(problemsLog, { kind: 'driver collision', text: `${mask(address)} was already signed up in this run (answered ${answer}): not counted` });
        }
        return { ...(await view('sign up (driver collision)')), signedUp: { role, n, address, status: 'driver collision (not counted)' }, refused: `this run's address ${address} was already signed up by another driver of the run: not counted; sign up again (the next number is taken)` };
      }
      return { ...(await view('sign up (refused by the product)')), signedUp: { role, n, address, status: `refused by the product (${answer})` }, refused: `the product refused the sign-up (${answer}): read its message on the screen` };
    }
    // the post went: the account is the run's from here on (recorded for the cleanup, counted), whatever happens next
    rec = { role, n, address, status: 'unconfirmed' };
    RUN_ACCOUNTS.push(rec);
    CREDS.set(address, { password, role, n });
    saveAccounts();
    const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
    const confirm = /(check|confirm|verify)\s+(your\s+)?(e-?mail|inbox|address)|we('ve| have)?\s+sent\s+(you\s+)?(an?\s+)?(e-?mail|link|code|message)|verification\s+(e-?mail|code|link)|enter the code/i.test(text);
    // a positive sign: the new address or its name on the screen, or a "who am I" answer naming it
    // after a 2xx or 3xx answer also: the run code, the full "<Role> <n>" or the user name (whole word, any case; never a
    // generic word such as test, revealwhy, owner or the role alone), or a signed-in phrase, that the sign-up page did
    // not already show
    const wordIn = (t, w) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`, 'iu').test(t);
    const tokens = [RUN_CODE, value.given, value.username].filter(Boolean);
    const accepted = answer !== null && answer >= 200 && answer < 400;
    const nameShown = accepted && tokens.some((t) => wordIn(text, t) && !wordIn(before, t));
    const phraseShown = accepted && SIGNED_IN_PHRASE.test(text) && !SIGNED_IN_PHRASE.test(before);
    const shown = text.toLowerCase().includes(address) || text.includes(`${Role} ${n}`) || text.includes(value.fullname) || SESSION.pending.whos.some((w) => w.email === address) || nameShown || phraseShown;
    const stillForm = (await page.locator('input[type=password]').filter({ visible: true }).count().catch(() => 0)) > 0 && SIGNUP_WORDS.test(words(new URL(page.url()).pathname));
    if (confirm) {
      rec.status = 'needs e-mail confirmation';
      saveAccounts();
      return { ...(await view('sign up (confirmation needed)')), signedUp: { ...rec }, couldNotTell: true, note: "the product asks to confirm the e-mail; the run's inbox is not live yet: report this job as could_not_tell" };
    }
    if (!shown) {
      rec.status = stillForm ? 'not accepted' : 'unconfirmed';
      saveAccounts();
      return { ...(await view('sign up (not confirmed)')), signedUp: { ...rec }, ...(stillForm ? { refused: 'the product did not accept the sign-up (the form is still there): read its message on the screen' } : { note: 'the product did not show the new account (no address or name on the screen): it is recorded for the cleanup, not used' }) };
    }
    // signed up and signed in: the session is ours, and this account signs in again on a session change
    const stores = await page.evaluate(() => [localStorage, sessionStorage].map((st) => Array.from({ length: st.length }, (_, i) => [st.key(i), st.getItem(st.key(i)) ?? '']))).catch(() => []);
    SESSION.inSignIn = false;
    ACTIVE.username = address;
    ACTIVE.password = password;
    markSession(await context.cookies().catch(() => []), SESSION.pending.tokens, SESSION.pending.whos, stores);
    rec.status = 'signed up';
    saveAccounts();
    return { ...(await view('sign up a test account')), signedUp: { ...rec }, session: { marks: SESSION.marks.size, tokens: SESSION.bearers.size } };
  } finally {
    SU = null;
    SESSION.inSignIn = false;
  }
}
async function act(a) {
  if (a.action === 'cleanup') return { cleanup: await doCleanup({ all: env.JC_CLEANUP_ALL === '1' }) };
  if (a.action === 'stop') {
    // the header describes the walk: it is taken before the cleanup (whose own sign-in would reset the session's state)
    const walkHeader = accountHeader();
    const recording = await finishWalk();
    if (recording?.saved && !recording.truncated && env.JC_SIGNAL_SCOPE && env.JC_SIGNAL_DIR) {
      try {
        const scope = JSON.parse(env.JC_SIGNAL_SCOPE);
        if (scope.site !== START.origin) throw Error('Different site');
        const { inspectRecording } = await import('./signals.mjs');
        recording.landmarks = await inspectRecording(env.JC_SIGNAL_DIR, scope, path.join(OUT, 'journey.rrweb.gz'));
      } catch {
        recording.landmarks = { unavailable: true };
      }
    }
    const cleanup = MODE === 'act' && !a.noCleanup ? await doCleanup({ all: env.JC_CLEANUP_ALL === '1' }) : null;
    await saveNeverFound();
    // the walk's end, on record: is the site still there, is it still the build the walk began on, and was the end ours
    if (!WALK.ended) {
      WALK.endProbe = await probeStart();
      WALK.build.markAtEnd = WALK.endProbe.mark ?? null;
      WALK.endProbe = { ok: WALK.endProbe.ok, status: WALK.endProbe.status };
      logLine += 1; // the stop's own line, so "near the end" counts from it
      WALK.ended = true;
      saveWalk();
      logLine -= 1;
    }
    setTimeout(() => browser.close().then(() => process.exit(0)), 50);
    const count = (f) => {
      try {
        return fs.readFileSync(f, 'utf8').split('\n').filter((l) => l && !l.includes('"signIn":true')).length;
      } catch {
        return 0;
      }
    };
    const writes = count(writesLog);
    const measured = MEASURE || saveFarCount ? measuredSummary() : null;
    let ownHash = null;
    try {
      ownHash = crypto.createHash('sha256').update(fs.readFileSync(OWN_IDS)).digest('hex');
    } catch {
      ownHash = null;
    }
    // what the run sent with real_sends or broadcast cannot be undone by the cleanup: listed (masked)
    const sent = (() => {
      try {
        return fs.readFileSync(switchesLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.run === runId() && (x.switch === 'real_sends' || x.switch === 'broadcast')).map((x) => ({ at: x.at, switch: x.switch, path: x.path, to: x.to ?? [], status: 'sent, cannot be undone' }));
      } catch {
        return [];
      }
    })();
    if (cleanup) cleanup.sentCannotUndo = sent;
    return { stopped: true, header: walkHeader, walk: { interruption: WALK.interruption, build: WALK.build, viewport: WALK.viewport, record: walkFile }, ...(WALK.interruption ? { interruption: WALK.interruption } : {}), ...(recording ? {recording} : {}), ...(cleanup ? { cleanup } : {}), ...(SKIPPED.length ? { left: SKIPPED } : {}), ...(sent.length ? { sent } : {}), ...(measured ? { measured } : {}), ownIds: { file: OWN_IDS, sha256: ownHash, count: CREATED.size }, actions: actionsLog, actionCount: logLine + 1, problems: problemsSummary(), writes: writesLog, writeCount: writes, stops: stopsLog, stopCount: count(stopsLog), ...(MODE === 'act' && writes === 0 ? { warning: 'act mode made no writes: if the product saves through another host (an API), add it to JC_ACT_ORIGINS' } : {}) };
  }
  if (!a.internal && WALK.preflight.start?.ok === false && !hosted) return { refused: SITE_DOWN, interruption: 'site_unreachable' };
  if (!a.internal && n - 1 >= MAX_STEPS) return (await saveNeverFound(), { refused: `step budget (${MAX_STEPS}) used up: stop, and report this route as skipped (budget), never as not done`, budget: true });
  // a sign-out the walk itself takes (a "Sign out" press, a sign-out address): its answer may sign our account out
  SESSION.walkSignOut = (/^(click|press|hover)$/.test(String(a.action)) && /(^|[^a-z])(log ?out|sign ?out|log off|sign off|end session)([^a-z]|$)/i.test(String(a.name ?? ''))) || (a.action === 'open' && SIGN_OUT_WORDS.test(words(String(a.url ?? ''))));
  // the session changed (unverified or switched): never acted on, never released; clear it and sign in again
  if (SESSION.active && SESSION.state !== 'ours' && !SESSION.inSignIn && !freshing && a.action !== 'look') {
    if (SESSION.state === 'failed') return { refused: sessionRefusal(), couldNotTell: true };
    const why = SESSION.why;
    if (SESSION.state === 'signedout') {
      if (SESSION.signOuts >= MAX_RESIGNINS) return { refused: `the walk signed out ${MAX_RESIGNINS} times already: stop, and report this job as could_not_tell`, couldNotTell: true };
      SESSION.signOuts += 1;
      const r = await freshSignIn(false);
      return { ...r, signedInAgain: true, note: 'the walk signed out: our test account signed in again (not counted as a session change); the action asked for was not done: look at this screen and go on from it' };
    }
    if (SESSION.resignIns >= MAX_RESIGNINS) return { refused: `the session changed again (${why}) after ${MAX_RESIGNINS} fresh sign-ins of our test account: stop, and report this job as could_not_tell`, couldNotTell: true };
    const r = await freshSignIn();
    return { ...r, sessionChanged: why, freshSignIn: SESSION.resignIns, note: `the session changed (${why}): its cookies and storage were cleared and our test account signed in again (${SESSION.resignIns} of ${MAX_RESIGNINS}); the action asked for was not done: look at this screen and go on from it` };
  }
  actStart = Date.now();
  const name = String(a.name ?? '').slice(0, 120);
  switch (a.action) {
    case 'open': {
      let u;
      try {
        u = new URL(String(a.url ?? ''), ORIGINS.has(new URL(page.url()).origin) ? page.url() : START);
      } catch {
        u = new URL(String(a.url ?? ''), START);
      }
      if (!ORIGINS.has(u.origin)) return { refused: 'that address is not the product' };
      await page.goto(u.toString(), { timeout: 30000 }).catch(() => undefined);
      return view(`open ${u.pathname}`);
    }
    case 'click':
    case 'hover': {
      if (!name.trim()) return { refused: 'Provide a visible control name. Coordinates are not supported.' };
      const found = await control(name, { index: a.index, near: a.near });
      // covered: the press is a real attempt (a step, with its picture); the cover is named and logged, and one answer to that
      // same overlay is allowed after it (the banner rule)
      if (!found.l && found.covered && a.action === 'click') {
        COVERED = found.covered;
        return { ...(await view(`click ${name} (covered)`)), refused: found.why, covered: found.covered };
      }
      // G37: off the screen: a fresh picture and where the page is scrolled come with the refusal (the page may have moved
      // by itself since the visitor's last look), so the next step starts from what is really there
      if (!found.l && /is not on the screen now/.test(found.why ?? '')) {
        const scrollY = await page.evaluate(() => Math.round(scrollY)).catch(() => null);
        return { ...(await view(`${a.action} ${name} (not on the screen)`)), refused: found.why, scrollY };
      }
      // not found: no step is used, and the screen is as it was
      if (!found.l) return { refused: found.why, controls: (await controlsNow()).map(mask) };
      const l = found.l;
      // the banner rule: a press inside a cookie banner or a chat widget only after a press this walk needed was covered by
      // that same overlay, once, with the visitor's why; any other layer (a dialog, a sticky bar) is never held back
      let bannerAnswer = null;
      if (a.action === 'click') {
        const inside = await l.evaluate(OVERLAY_OF, 'in').catch(() => null);
        if (inside && (inside.kind === 'consent' || (inside.kind === 'chat' && ROUTE !== 'assistant'))) {
          const same = COVERED && COVERED.kind === inside.kind && (!COVERED.words || !inside.words || mask(inside.words).startsWith(COVERED.words.slice(0, 30)) || COVERED.words.startsWith(mask(inside.words).slice(0, 30)));
          // (each refusal of the banner rule is a stop of ours, logged and said back)
          if (!same) {
            const why = `leave ${COVER_NAME[inside.kind]} alone unless it is in the way: press what the job needs; if ${COVER_NAME[inside.kind]} covers it, the answer says so`;
            refuse('PRESS', page.url(), why, false); // logged as a stop; said back in this answer only
            return { refused: why, stoppedByGuard: why, harm: harmOf(why) };
          }
          if (!String(a.why ?? '').trim()) {
            const why = `say why you answer ${COVER_NAME[inside.kind]} (add "why" to the action)`;
            refuse('PRESS', page.url(), why, false); // logged as a stop; said back in this answer only
            return { refused: why, stoppedByGuard: why, harm: harmOf(why) };
          }
          bannerAnswer = { kind: inside.kind, words: COVERED.words };
          COVERED = null;
        }
      }
      const what = await nameOf(l).catch(() => ({ name: '', action: '', submits: '' }));
      const said = `${name} ${what.name}`;
      if (a.action === 'click') {
        const no = await pressRefusal(name, l);
        if (no) return { refused: no };
        pressedLog.push({ screen: currentScreen, name: mask(String(what.name || name).slice(0, 120)) });
        const d = await depthOf(l);
        pressTarget = await l
          .evaluate((e) => {
            const r = e.getBoundingClientRect();
            const role = (e.getAttribute('role') || '').toLowerCase();
            const tag = e.tagName.toLowerCase();
            const kind = role === 'tab' ? 'tab' : role === 'menuitem' ? 'menu item' : role === 'link' || tag === 'a' ? 'link' : role === 'button' || tag === 'button' || (tag === 'input' && /^(submit|button|reset)$/.test(e.type)) ? 'button' : role || tag;
            return { targetBox: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), scrollY: Math.round(scrollY) }, targetKind: kind, greyed: !!(e.disabled || e.getAttribute('aria-disabled') === 'true') };
          })
          .catch(() => null);
        pressDepth = d ? { screensDown: Math.round(d.depth * 100) / 100, scrollsSinceChange: lastChange && lastChange.screen === currentScreen ? scrollsSinceChange : 0, ...(d.sticky ? { docked: true } : {}) } : null;
        const label = String(what.name || name);
        const limit = SAVE_FAR.screens?.[DEVICE] ?? SAVE_FAR.minScreens ?? 2;
        if (d && COMMIT.test(label) && lastChange && lastChange.screen === currentScreen && !d.sticky && !lastChange.commitInView && d.depth - lastChange.depth >= limit) {
          saveFar(n + 1, `"${label}" is ${fmt(d.depth - lastChange.depth)} screens below the last change, with no docked copy in view (${deviceWords()})`, label);
        }
        if (d && COMMIT.test(label)) lastChange = null; // the change was committed
        const at = await page.evaluate(() => [scrollX, scrollY]).catch(() => [0, 0]);
        await l.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => undefined);
        actStart = Date.now();
        const ok = await l.click({ timeout: 3000 }).then(() => true).catch((e) => ((pressFailed = `"${name}" could not be pressed within 3 s (it kept moving, or the page was busy: the product's slowness or our timeout, not our guard): ${String(e.message).split('\n')[0].slice(0, 100)}`), false));
        // a press that failed leaves the page where the person had it
        if (!ok) await page.evaluate(([x, y]) => scrollTo(x, y), at).catch(() => undefined);
      } else await l.hover({ timeout: 3000 }).catch(() => undefined);
      const v0 = await view(`${a.action} ${name}${a.near ? ` near "${a.near}"` : ''}${a.index ? ` #${a.index}` : ''}`);
      const v = bannerAnswer ? { ...v0, bannerAnswer } : v0;
      return found.of > 1 && !a.index && !a.near ? { ...v, note: `${found.of} controls are named "${name}"; the first was pressed. Add "near" (text next to it) or "index" to choose.` } : v;
    }
    case 'type': {
      const t = String(a.text ?? '').slice(0, 2000);
      if (holdsSecret(t)) return { refused: 'that text cannot be typed' };
      const f = await field(String(a.label ?? ''), { index: a.index });
      if (f?.outOfRange) return { refused: `there are ${f.outOfRange} boxes named "${a.label}": index is 1 to ${f.outOfRange}` };
      if (!f) return { refused: `no box "${a.label}" on the screen`, controls: (await controlsNow()).map(mask) };
      if ((await f.getAttribute('type').catch(() => '')) === 'password') return { refused: 'Password fields require protected sign-in or isolated registration. Stop before submission and report incomplete coverage.' };
      // G28: a checkout page may be read; its payment fields (a card, its code, its expiry, the name on it) are never typed into
      const cardBox = await f.evaluate((e) => /^cc-/i.test(e.getAttribute('autocomplete') || '') || /(^|[^a-z])(card_?(number|num|no|cvc|cvv|exp\w*|holder|name)|cardnumber|cvc|cvv|csc|cc_?(num|number|exp\w*|name|csc))([^a-z]|$)/i.test(`${e.getAttribute('name') || ''} ${e.id || ''} ${e.getAttribute('aria-label') || ''}`)).catch(() => false);
      if (cardBox || /^(card number|credit card( number)?|cvc|cvv|security code|expiry( date)?|expiration( date)?|name on card)$/i.test(String(a.label ?? '').trim()) || luhn(t)) return { refused: 'payment fields are never typed into: stop here and report what the screen shows' };
      if (await f.evaluate((e) => e.tagName === 'BUTTON' || /^(button|submit|reset|image)$/i.test(e.type || '') || e.getAttribute('role') === 'button').catch(() => true)) return { refused: `"${a.label}" is a button, not a box to type into` };
      if (t.trim().length >= 3) TYPED.add(t.trim());
      typedNow = t.length;
      // a date box takes yyyy-mm-dd: a date typed as a person writes it (12/24/2026, 24.12.2026) is turned into that
      const kind = (await f.getAttribute('type').catch(() => '')) ?? '';
      let v = t;
      const md = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(t);
      if (md && /^(date|datetime-local)$/.test(kind)) {
        let [mm, dd] = t.includes('.') ? [md[2], md[1]] : [md[1], md[2]]; // 24.12.2026 is day first; 12/24/2026 month first
        if (Number(mm) > 12) [mm, dd] = [dd, mm];
        v = `${md[3]}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}${kind === 'datetime-local' ? 'T09:00' : ''}`;
      }
      actStart = Date.now();
      const cannot = (e) => (pressFailed = `could not type into "${a.label}": ${String(e.message).split('\n')[0].slice(0, 100)} (the page did not take it in time; this is not our guard)`);
      if (await f.evaluate((e) => e.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(e.tagName)).catch(() => false)) {
        // G20: an editor keeps its own model from input events: focus it, select what it holds, and insert the text as typing
        // would (a selection replaced, as a box's fill replaces its value)
        await f.focus({ timeout: 8000 })
          .then(() => f.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }))
          .then(() => (v ? page.keyboard.insertText(v) : page.keyboard.press('Delete')))
          .catch(cannot);
      } else await f.fill(v, { timeout: 8000 }).catch(cannot);
      await noteChange(f);
      return view(`type into ${a.label}`);
    }
    case 'select': {
      const f0 = await field(String(a.label ?? ''), { trigger: true, index: a.index });
      if (f0?.outOfRange) return { refused: `there are ${f0.outOfRange} boxes named "${a.label}": index is 1 to ${f0.outOfRange}` };
      const f = f0;
      if (!f) return { refused: `no box "${a.label}" on the screen`, controls: (await controlsNow()).map(mask) };
      const isSelect = await f.evaluate((e) => e.tagName === 'SELECT').catch(() => false);
      if (isSelect) {
        const want = String(a.option ?? '');
        const optEl = f.locator('option').filter({ hasText: new RegExp(`^\\s*${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first();
        const noOpt = (await optEl.count().catch(() => 0)) > 0 ? await pressRefusal(String(a.option ?? ''), optEl) : null;
        if (noOpt) return { refused: noOpt };
        actStart = Date.now();
        await f.selectOption({ label: String(a.option ?? '') }, { timeout: 8000 }).catch(() => (pressFailed = `no choice "${a.option}" in "${a.label}"`));
      }
      else {
        // a custom select (MUI and similar): open it, then choose the option in the list it shows (often a portal);
        // the trigger and the option pass the same press checks as any button
        const noTrigger = await pressRefusal(String(a.label ?? ''), f);
        if (noTrigger) return { refused: noTrigger };
        await f.click({ timeout: 3000 }).catch(() => undefined);
        const opt = page.getByRole('option', { name: String(a.option ?? ''), exact: true }).filter({ visible: true }).first();
        if ((await opt.count().catch(() => 0)) > 0) {
          const noOption = await pressRefusal(String(a.option ?? ''), opt);
          if (noOption) {
            await page.keyboard.press('Escape').catch(() => undefined);
            return { refused: noOption };
          }
        }
        actStart = Date.now();
        const ok = await opt.click({ timeout: 3000 }).then(() => true).catch(() => false);
        if (!ok) {
          await page.keyboard.press('Escape').catch(() => undefined);
          pressFailed = `no choice "${a.option}" in the list "${a.label}" opened`;
        }
      }
      await noteChange(f);
      return view(`choose ${a.option} in ${a.label}`);
    }
    case 'key':
      if (!/^(Enter|Tab|Shift\+Tab|Escape|ArrowDown|ArrowUp|ArrowLeft|ArrowRight|PageDown|PageUp|Home|End|Space)$/.test(String(a.key))) return { refused: 'keys: Enter, Tab, Shift+Tab, Escape, Space, arrows, PageDown, PageUp, Home, End' };
      if (/^(PageDown|End|ArrowDown|Space)$/.test(String(a.key))) scrollsSinceChange += 1;
      if (/^(ArrowUp|ArrowDown|Home|End|PageUp|PageDown)$/.test(String(a.key))) {
        // on a focused native select, these keys choose an option: it passes the press checks first
        const sel = page.locator('select:focus').first();
        if ((await sel.count().catch(() => 0)) > 0) {
          const next = await sel.evaluate((e, k) => {
            const i = e.selectedIndex;
            const n = e.options.length;
            const j = k === 'ArrowDown' || k === 'PageDown' ? Math.min(n - 1, i + 1) : k === 'ArrowUp' || k === 'PageUp' ? Math.max(0, i - 1) : k === 'Home' ? 0 : n - 1;
            return e.options[j] ? e.options[j].text.trim() : '';
          }, String(a.key)).catch(() => '');
          if (next) {
            const no = await pressRefusal(next, sel.locator('option').filter({ hasText: next }).first());
            if (no) return { refused: no };
          }
        }
      }
      if (/^(Enter|Space)$/.test(String(a.key))) {
        const focused = page.locator(':focus').first();
        if ((await focused.count().catch(() => 0)) > 0) {
          const fname = await focused.evaluate((e) => String(e.getAttribute('aria-label') || e.innerText || e.value || e.textContent || '').trim().slice(0, 120)).catch(() => '');
          const no = await pressRefusal(fname || '(focused)', focused);
          if (no) return { refused: no };
        }
      }
      actStart = Date.now();
      await page.keyboard.press(String(a.key));
      if (/^(Shift\+)?Tab$/.test(String(a.key))) await measureFocus(n + 1);
      return view(`key ${a.key}`);
    case 'scroll':
    case 'swipe': {
      scrollsSinceChange += 1;
      const dir = ['up', 'down', 'left', 'right'].includes(a.direction) ? a.direction : a.action === 'swipe' ? 'up' : 'down';
      const vp = page.viewportSize() ?? { width: 1440, height: 900 };
      // scroll names where the view goes; swipe names where the finger goes, and the view goes the other way
      const way = a.action === 'swipe' ? -1 : 1;
      const [dx, dy] = { up: [0, -way], down: [0, way], left: [-way, 0], right: [way, 0] }[dir];
      // from the middle of the screen, so a fixed bar or sheet under the last press does not swallow it (on a touch
      // screen too: a synthetic touch gesture does not scroll in a headless browser, the wheel does)
      // "in": scroll the panel that holds these words (the wheel scrolls what is under the pointer)
      let at = [Math.round(vp.width / 2), Math.round(vp.height / 2)];
      if (a.in) {
        // the panel that scrolls: the closest scrollable box around those words (or the words' own box)
        const box = await page
          .getByText(String(a.in).slice(0, 120))
          .first()
          .evaluate((e) => {
            let c = e;
            while (c && c !== document.body) {
              const st = getComputedStyle(c);
              if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (c.scrollHeight > c.clientHeight || c.scrollWidth > c.clientWidth)) break;
              c = c.parentElement;
            }
            const r = (c && c !== document.body ? c : e).getBoundingClientRect();
            return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth), height: Math.min(r.height, innerHeight) };
          })
          .catch(() => null);
        if (!box) return { refused: `no "${a.in}" on the screen to scroll in`, controls: (await controlsNow()).map(mask) };
        at = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)];
      } else {
        // No panel named: scroll what a person would. First the panel around what they last pressed or typed in,
        // then an open dialog or side panel, and only then the page, but only a panel that can still move this way.
        const panel = await page.evaluate(([dx, dy]) => {
          const can = (c) => {
            const st = getComputedStyle(c);
            if (!/(auto|scroll|overlay)/.test(dy ? st.overflowY : st.overflowX)) return false;
            if (dy) return dy > 0 ? c.scrollTop + c.clientHeight < c.scrollHeight - 1 : c.scrollTop > 0;
            return dx > 0 ? c.scrollLeft + c.clientWidth < c.scrollWidth - 1 : c.scrollLeft > 0;
          };
          const shown = (c) => { const r = c.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
          const around = (e) => { for (let c = e; c && c !== document.body && c !== document.documentElement; c = c.parentElement) if (can(c) && shown(c)) return c; return null; };
          const overlay = (c) => { for (let x = c; x && x !== document.body; x = x.parentElement) { const st = getComputedStyle(x); if (x.matches('dialog[open],[role=dialog],[aria-modal=true],aside') || st.position === 'fixed' || st.position === 'sticky') return true; } return false; };
          let pick = window.__jcLastTouch instanceof Element && window.__jcLastTouch.isConnected ? around(window.__jcLastTouch) : null;
          if (!pick) {
            const all = [...document.querySelectorAll('body *')].filter((c) => c.clientHeight > 0 && can(c) && shown(c) && overlay(c));
            all.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
            pick = all[0] ?? null;
          }
          if (!pick) return null;
          const r = pick.getBoundingClientRect();
          const x = Math.max(r.left, 0), y = Math.max(r.top, 0);
          return [Math.round((x + Math.min(r.right, innerWidth)) / 2), Math.round((y + Math.min(r.bottom, innerHeight)) / 2)];
        }, [dx, dy]).catch(() => null);
        if (panel) at = panel;
      }
      await page.mouse.move(at[0], at[1]);
      // Sideways, only as far as something under the pointer (a panel, or the page) can still go: Chromium takes a sideways
      // wheel past the edge for "back", leaves the page, and the walk came up again at the top of the start page.
      let across = Math.round(vp.width * 0.7);
      if (dx) {
        const left = await page.evaluate(([x, y, d]) => {
          const vv = window.visualViewport;
          const rest = (pos, max) => (d > 0 ? max - pos : pos);
          for (let c = document.elementFromPoint(x + (vv?.offsetLeft ?? 0), y + (vv?.offsetTop ?? 0)); c && c !== document.body && c !== document.documentElement; c = c.parentElement)
            if (/(auto|scroll|overlay)/.test(getComputedStyle(c).overflowX) && rest(c.scrollLeft, c.scrollWidth - c.clientWidth) > 1) return rest(c.scrollLeft, c.scrollWidth - c.clientWidth);
          const wide = document.scrollingElement ?? document.documentElement;
          return rest(scrollX + (vv?.offsetLeft ?? 0), wide.scrollWidth - (vv?.width ?? innerWidth));
        }, [at[0], at[1], dx]).catch(() => 0);
        across = Math.max(0, Math.min(across, Math.floor(left)));
      }
      if (dy || across > 0) await page.mouse.wheel(dx * across, dy * Math.round(vp.height * 0.7));
      return view(`${a.action} ${dir}`);
    }
    case 'access_link': {
      // The link the owner's assistant showed them. Only the code bound at start.
      if (!hosted || !accessCode || approvalSent || START.origin !== 'https://my.revealwhy.com')
        return {refused:'No assistant approval link for this walk.'};
      accessLinkOpening = true;
      try { await page.goto(START.origin+'/app/start?code='+accessCode,{waitUntil:'domcontentloaded',timeout:25000}); }
      finally { accessLinkOpening = false; }
      return view('Open the link from the assistant');
    }
    case 'team_invite': {
      if (!hosted || env.JC_TEAM_SETUP!=='1' || env.JC_TEAM_MEMBER || teamSetup.token ||
          START.origin!=='https://my.revealwhy.com' || !/^[a-f0-9]{64}$/.test(a.teamToken))
        return {refused:'No managed invitation.'};
      teamSetup.token=a.teamToken;
      await page.goto(START.origin+'/app/invite#token='+teamSetup.token,{waitUntil:'domcontentloaded',timeout:25000});
      return view('Review the team invitation');
    }
    case 'reopen': {
      // Check the current permalink as a fresh GET. Never replay a form POST,
      // navigate to a caller-supplied address or reuse a sign-in callback.
      const here = new URL(page.url());
      if (here.origin !== START.origin || here.username || here.password || here.hash ||
          holdsSecret(here.href) || [...here.searchParams.keys()].some(k =>
            /code|state|token|key|secret|password|ticket|signature|session|assertion/i.test(k)))
        return { refused: 'Open a regular product page first.' };
      try {
        await page.goto(here.href, { waitUntil: 'domcontentloaded', timeout: 25000 });
      } catch {
        return { refused: 'Could not reopen the current page.' };
      }
      return view('reopen');
    }
    case 'back':
      await page.goBack({ timeout: 15000 }).catch(() => undefined);
      return view('back');
    case 'wait': {
      const s = Math.min(20, Math.max(1, Number(a.seconds) || (a.until ? 20 : 3)));
      if (a.until) {
        // until these words are on the screen (an assistant's answer, a result), at most the seconds given
        const ok = await page.getByText(String(a.until).slice(0, 200)).first().waitFor({ state: 'visible', timeout: s * 1000 }).then(() => true).catch(() => false);
        return { ...(await view(`wait until "${String(a.until).slice(0, 60)}"`)), found: ok };
      }
      await page.waitForTimeout(s * 1000);
      return view(`wait ${s} s`);
    }
    case 'signup':
      return doSignup(a);
    case 'signin': {
      if (!ACTIVE.username && !ACTIVE.password) return { refused: 'no test account was given for this walk' };
      // only on a sign-in screen: its address says so (or it is the sign-in service), and its form asks for nothing else
      let here;
      try {
        here = new URL(page.url());
      } catch {
        return { refused: 'not a sign-in screen' };
      }
      // a sign-in page that has been open a while holds a stale transaction (Auth0: access_denied, "initiated from the
      // wrong place"): open the product again, so its sign-in starts fresh
      if (isSignIn(here.toString()) && Date.now() - lastMainNav > Number(env.JC_SIGNIN_FRESH_MS ?? 30000)) {
        await page.goto(START.toString(), { timeout: 30000 }).catch(() => undefined);
        await settle();
        here = new URL(page.url());
      }
      const onSignInPage = () => isSignIn(here.toString()) || /(^| )(login|log in|signin|sign in|auth|session|sessions|sso|account login|u login)( |$)/i.test(words(here.pathname));
      if (!onSignInPage()) {
        // a landing page with a visible "Sign in" / "Log in": press it first (it opens the sign-in page)
        const entry = page.getByRole('link', { name: /^\s*(sign ?in|log ?in|login)\s*$/i }).or(page.getByRole('button', { name: /^\s*(sign ?in|log ?in|login)\s*$/i })).filter({ visible: true }).first();
        if ((await entry.count().catch(() => 0)) > 0 && (await reach(entry)) === 'ok') {
          await entry.click({ timeout: 3000 }).catch(() => undefined);
          await settle();
          here = new URL(page.url());
        }
      }
      if (!onSignInPage()) return { refused: 'signin works only on the sign-in page (its address must say login or sign in), and no "Sign in" or "Log in" was on the screen' };
      const other = await page.locator('form:has(input[type=password]) input:not([type=hidden]):not([type=password]):not([type=checkbox]):not([type=submit]):not([type=button]), form:has(input[type=password]) textarea, form:has(input[type=password]) select').filter({ visible: true }).evaluateAll((els) => els.filter((e) => !/user|mail|login|name|account|id/i.test(`${e.name} ${e.id} ${e.type} ${e.autocomplete}`)).length).catch(() => 0);
      if (other > 0) return { refused: 'this form asks for more than a sign-in: signin is not used here' };
      signingIn = true;
      signinOrigin = here.origin;
      SESSION.inSignIn = true; // its answers' tokens and who they name are noted, not judged
      SIGNIN_RUNNING = true;
      SESSION.pending = { tokens: [], whos: [], signin: [], refresh: [], grants: [], hops: 0 };
      stage('prepare');
      PRE_TOKENS = await preTokens();
      const beforeCookies = new Set((await context.cookies()).map(c=>c.value));
      const wasActive = SESSION.active;
      SESSION.active = false; // a sign-in starts a fresh session: its marks are taken again when it is done
      let marked = false;
      try {
        stage('fields');
        const user = page.locator('input[type=email], input[autocomplete=username], input[autocomplete=email], input[name*=user i], input[name*=email i], input[name*=login i], input[id*=user i], input[id*=email i]').filter({ visible: true }).first();
        const pass = page.locator('input[type=password]').filter({ visible: true }).first();
        let last = null;
        if (ACTIVE.username && (await user.count()) > 0 && !(await user.inputValue().catch(() => ''))) {
          await user.fill(ACTIVE.username);
          last = user;
        }
        if (ACTIVE.password && (await pass.count()) > 0) {
          await pass.fill(ACTIVE.password);
          last = pass;
        }
        if (!last) return { refused: 'no sign-in box on this screen: open the sign-in page first', ...(await view('(no sign-in box)')) };
        // the post this sign-in makes is its form's own, marked before the driver submits it (once per cleanup sign-in)
        if (!cleaning || !SIGNIN_POST) {
          const f = await last.evaluate((e) => (e.form ? { method: (e.form.getAttribute('method') || 'get').toUpperCase(), url: e.form.action } : null)).catch(() => null);
          SIGNIN_POST = f ? { method: f.method, url: f.url, used: false, sent: false } : null;
        }
        // a sign-in page may do its own work before it submits (Auth0 Lock, a pre-submit call): wait for the page to move
        // on (up to 5 s) before the sign-in phase ends, so its own submit still counts as the sign-in
        const moved = page.waitForNavigation({ timeout: 5000 }).catch(() => undefined);
        stage('submit');
        await last.press('Enter', { noWaitAfter: true });
        stage('navigation');
        await moved;
        await page.waitForLoadState('networkidle', { timeout: hosted ? 1800 : 10000 }).catch(() => undefined);
        stage('exchange');
        await signinSettled();
        // a stale transaction is refused by the sign-in service: once, start again from the product and sign in again
        stage('redirect');
        if (hosted && originOf(page.url()) !== START.origin) {
          // A pending cross-origin navigation may have destroyed the old execution context.
          // Wait on a navigation event, never evaluate against the disappearing document.
          await page.waitForURL(u => u.origin === START.origin, {waitUntil:'commit',timeout:4500}).catch(() => undefined);
          if (originOf(page.url()) !== START.origin) {
            stage('external-result');
            await page.waitForLoadState('domcontentloaded', {timeout:3000}).catch(() => undefined);
          }
        }
        // Only the identity page may need the stale-transaction message check. Do not
        // synchronously lay out the entire application during the cross-site handover.
        const denied = /[?&#]error=access_denied/.test(page.url()) ||
          ((!hosted || originOf(page.url()) !== START.origin) &&
            await page.getByText(/initiated from the wrong place/i).first().isVisible().catch(() => false));
        stage('identity');
        if (denied && hosted) {
          return { ...(await view('sign-in declined')), signInStatus: 'unverified', refused: 'The identity service declined the sign-in. Stop and review access.' };
        }
        if (denied) {
          await page.goto(START.toString(), { timeout: 30000 }).catch(() => undefined);
          await settle();
          const entry2 = page.getByRole('link', { name: /^\s*(sign ?in|log ?in|login)\s*$/i }).or(page.getByRole('button', { name: /^\s*(sign ?in|log ?in|login)\s*$/i })).filter({ visible: true }).first();
          if ((await entry2.count().catch(() => 0)) > 0) {
            await entry2.click({ timeout: 3000 }).catch(() => undefined);
            await settle();
          }
          // fill nothing unless this is a sign-in page again (the sign-in service, or a login address of the product)
          let again;
          try {
            again = new URL(page.url());
          } catch {
            again = null;
          }
          const boxes = await page.locator('input[type=password], input[type=email], input[autocomplete=username]').filter({ visible: true }).count().catch(() => 0);
          if (!again || boxes === 0 || !(isSignIn(again.toString()) || /(^| )(login|log in|signin|sign in|auth|u login)( |$)/i.test(words(again.pathname)))) return { refused: 'the sign-in service refused a stale sign-in, and the fresh start did not reach a sign-in page: open it and sign in again', ...(await view('(sign-in refused)')) };
          const other2 = await page.locator('form:has(input[type=password]) input:not([type=hidden]):not([type=password]):not([type=checkbox]):not([type=submit]):not([type=button]), form:has(input[type=password]) textarea, form:has(input[type=password]) select').filter({ visible: true }).evaluateAll((els) => els.filter((e) => !/user|mail|login|name|account|id/i.test(`${e.name} ${e.id} ${e.type} ${e.autocomplete}`)).length).catch(() => 0);
          if (other2 > 0) return { refused: 'the fresh sign-in form asks for more than a sign-in: signin is not used here', ...(await view('(sign-in refused)')) };
          signingIn = true; // landing back on the product ended the first attempt's sign-in phase
          signinOrigin = again.origin;
          const user2 = page.locator('input[type=email], input[autocomplete=username], input[autocomplete=email], input[name*=user i], input[name*=email i], input[name*=login i], input[id*=user i], input[id*=email i]').filter({ visible: true }).first();
          const pass2 = page.locator('input[type=password]').filter({ visible: true }).first();
          let last2 = null;
          if (ACTIVE.username && (await user2.count()) > 0 && !(await user2.inputValue().catch(() => ''))) {
            await user2.fill(ACTIVE.username);
            last2 = user2;
          }
          if (ACTIVE.password && (await pass2.count()) > 0) {
            await pass2.fill(ACTIVE.password);
            last2 = pass2;
          }
          if (last2) {
            if (!cleaning) {
              const f2 = await last2.evaluate((e) => (e.form ? { method: (e.form.getAttribute('method') || 'get').toUpperCase(), url: e.form.action } : null)).catch(() => null);
              SIGNIN_POST = f2 ? { method: f2.method, url: f2.url, used: false, sent: false } : null;
            }
            await last2.press('Enter');
            await page.waitForLoadState('networkidle', { timeout: hosted ? 1800 : 10000 }).catch(() => undefined);
            await signinSettled();
          }
        }
        // the sign-in is over: the product's own requests from here are judged as the product's
        signingIn = false;
        signinOrigin = null;
        // our session: the cookies this sign-in set, and the tokens the page now keeps
        stage('storage');
        const stores = await page.evaluate(() => [localStorage, sessionStorage].map((st) => Array.from({ length: st.length }, (_, i) => [st.key(i), st.getItem(st.key(i)) ?? '']))).catch(() => []);
        SESSION.inSignIn = false;
        markSession(await context.cookies().catch(() => []), SESSION.pending.tokens, SESSION.pending.whos, stores);
        marked = true;
        // A cookie can be a transaction or CSRF cookie on a rejected login.
        stage('verify');
        const returned = ORIGINS.has(originOf(page.url()));
        const challenge = await page.locator('input[type=password],input[autocomplete=one-time-code]').filter({visible:true}).count().catch(()=>1);
        const rejected = await page.getByText(/could not read your account|unable to load your account|wrong (email|password)|invalid (email|password|credentials|username)|incorrect (email|password|username)|sign.in failed|account (is )?(locked|blocked)|too many attempts/i).filter({visible:true}).count().catch(()=>1);
        // lane 9: a session cookie is known by being new, not by its name (fw_sid, _app and the like are sessions too); a
        // rejected login is still caught by the password field, the rejection words and the return to the product
        const freshMark = [...SESSION.marks].some(([, values])=>[...values].some(v=>!beforeCookies.has(v)));
        const freshToken = [...SESSION.bearers].some(t=>!PRE_TOKENS.has(t));
        if (!returned || rejected || challenge || SESSION.identityMismatch || !(freshMark || freshToken)) {
          // Keep the write guard active even if a rejected login left cookies behind.
          SESSION.active = true;
          SESSION.state = 'failed';
          SESSION.marks.clear();
          SESSION.bearers.clear();
          SESSION.refresh.clear();
          SESSION.grants.clear();
          SESSION.primaryBearer = null;
          SIGNIN_RUNNING = false;
          return { ...(await view('sign-in not verified')), signInStatus: rejected ? 'rejected' : 'unverified', refused: rejected ? 'Sign-in rejected. Do not retry this account.' : 'No confirmed sign-in. Check the sign-in service, challenge or session before continuing.' };
        }
        // the writes held during the window go now, judged with our session; the screen shows their answer
        SIGNIN_RUNNING = false;
        for (const until = Date.now() + 5000; HELD.size && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100));
        if (HELD.size === 0) await page.waitForLoadState('networkidle', { timeout: hosted ? 1800 : 5000 }).catch(() => undefined);
        return { ...(await view('sign in with the test account')), signIn: [...SEEN_SIGNIN], session: { marks: SESSION.marks.size, tokens: SESSION.bearers.size } };
      } finally {
        SIGNIN_RUNNING = false;
        signingIn = false;
        signinOrigin = null;
        identity.clear();
        if (!cleaning) SIGNIN_POST = null;
        SESSION.inSignIn = false;
        if (!marked) SESSION.active = wasActive; // a sign-in that did not finish leaves the earlier session's rules in force
      }
    }
    case 'look':
      return view('look');
    case 'keep': {
      // J2: keep what a chain hands over (a copied link, a link on the screen by its name, this page, or the record this walk
      // just made) for the next walk. It goes to the run folder only (handover.json, in JC_HANDOVER's shape); the answer
      // and every log say its kind, length and hash, never the value.
      const from = String(a.from ?? '');
      let k = null;
      if (from === 'copied') {
        const t = await page.evaluate(() => (typeof window.__jcTakeCopy === 'function' ? window.__jcTakeCopy() : null)).catch(() => null);
        if (typeof t === 'string' && t.trim()) {
          let u = null;
          try {
            u = /^https?:\/\//i.test(t.trim()) ? new URL(t.trim()) : null;
          } catch {
            u = null;
          }
          k = u ? { gives: 'link', link: u.href } : { gives: 'text', text: t.trim() };
        }
      } else if (from === 'link') {
        const l = page.getByRole('link', { name: String(a.name ?? ''), exact: false }).filter({ visible: true }).first();
        const href = (await l.count().catch(() => 0)) > 0 ? await l.getAttribute('href').catch(() => null) : null;
        if (href) {
          try {
            const u = new URL(href, page.url());
            if (/^https?:$/.test(u.protocol)) k = { gives: 'link', link: u.href };
          } catch {
            k = null;
          }
        }
      } else if (from === 'page') {
        if (/^https?:/i.test(page.url())) k = { gives: 'link', link: page.url() };
      } else if (from === 'record') {
        const own = readOwn();
        const all0 = (Array.isArray(own._scope?.[OWN_KEY]) ? own._scope[OWN_KEY] : []).filter((r) => r.run === runId() && !r.cleanup && r.outcome !== 'unknown');
        // G32c: an action on a record this run made (its path, its id, then more: …/348/approve) is not a new record
        const recs = all0.filter((r) => !all0.some((o) => o !== r && o.id && String(r.path ?? '').startsWith(`${o.path}/${o.id}/`)));
        const r = recs.at(-1);
        if (r?.id) k = { gives: 'record', id: String(r.id), collection: String(r.path ?? '').split('/').filter(Boolean).pop() ?? '' };
        else if (r) return { refused: "this walk made a record, but its id is not known from the create response. Verify it manually before continuing" };
      } else return { refused: 'keep takes from: copied, link (with its name), page or record' };
      if (!k) return { refused: from === 'copied' ? 'nothing was copied since the last keep' : from === 'link' ? `no link "${a.name}" on the screen` : from === 'record' ? 'this walk has made no record yet' : 'nothing to keep here' };
      const value = k.link ?? k.id ?? k.text ?? '';
      if (holdsSecret(value)) return { refused: 'that cannot be kept (it holds the test account)' };
      if (typeof a.what === 'string' && a.what.trim()) k.what = a.what.trim().slice(0, 120);
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, 'handover.json'), JSON.stringify(k, null, 1));
      const kept = { gives: k.gives, chars: value.length, sha256: crypto.createHash('sha256').update(value).digest('hex').slice(0, 12) };
      return { ...(await view(`keep ${k.gives}`)), kept, say: `kept ${k.gives === 'record' ? 'the record' : `a ${k.gives}`} for the next walk (${value.length} characters; not shown)` };
    }
    default:
      return { refused: 'unknown action' };
  }
}

// lane 6: a person's patience and what a person can see, by rule (realism.mjs; JC_REALISM=off answers as before)
const REALISM = realism({ env, device: DEVICE, route: ROUTE, out: OUT });
const realismCtx = (before) => ({ page, frames: productFrames, before, now: screenNow, pressTarget, pressDepth, mask });
const doneOnRecord = () => WITNESS.items.length > 0 && WITNESS.record().every((e) => e && !e.onScreenAtStart);
let busy = Promise.resolve();
const server = http
  .createServer((req, res) => {
    let b = '';
    req.on('data', (c) => {
      b += c;
      if (b.length > 100000) req.destroy();
    });
    req.on('end', () => {
      // only our own curl: the start token, and never a browser (a page in any browser sends an Origin header)
      if (req.headers['x-jc'] !== TOKEN || req.headers.origin || req.url !== '/do') {
        res.writeHead(403);
        return res.end('{}');
      }
      busy = busy.then(async () => {
        let out;
        const before = screenNow;
        try {
          const command = JSON.parse(b || '{}');
          if (['signin','signup','cleanup'].includes(command.action) && walkRecording) {
            recordingEnded = true;
            walkRecording = null;
          }
          out = (await REALISM.before(command, realismCtx(before))) ?? (await act(command));
          // lane 9: a refused press or typing names its harm too (a press that may pay: money)
          if (out && !out.harm && (out.stoppedByGuard || out.refused) && harmOf(out.stoppedByGuard ?? out.refused) !== 'none') out.harm = harmOf(out.stoppedByGuard ?? out.refused);
          noteWalk(out);
          out = await REALISM.after(command, out, realismCtx(before));
          if (out?.step) await seenInView();
          if (command.action === 'signin' && out?.session && SESSION.active) await recordWalk(true);
        } catch (e) {
          out = { error: mask(String(e?.message ?? e).split('\n')[0]) };
        }
        try {
          out.log = logAction(JSON.parse(b || '{}'), out, before);
          if (out.step && doneOnRecord()) REALISM.finish(out.step);
          // what a helper cites for this answer: the action-log line, and the screenshot that belongs to it
          if (out.screenshot) out.cite = `log ${out.log} (${path.basename(out.screenshot)})`;
        pressDepth = null;
        giveUp = null;
        pressTarget = null;
        typedNow = null;
        if (!WALK.ended) saveWalk();
        } catch {
          /* a body that is not JSON was answered with an error above */
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        if (env.JC_SCREENSHOTS_ONLY === '1') {
          for (const key of Object.keys(out)) if (!['screenshot','noScreenshot','frameCheck','interruption','step','log','cite','refused','resourceWarning','signInStatus','stopped','stoppedByGuard','harm','stoppedAt','error'].includes(key)) delete out[key];
        }
        res.end(JSON.stringify(out));
      });
    });
  });
let port = PORT;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < PORT + 20) {
    port += 1;
    return server.listen(port, '127.0.0.1');
  }
  console.log(JSON.stringify({ ready: false, error: `no free port from ${PORT} to ${port}: ${e.code}` }));
  browser.close().finally(() => process.exit(2));
});
server.on('listening', async () => {
  await resolveHandover().catch(() => undefined);
  if (!ACTIVE.username && !ACTIVE.password && env.JC_SIGNUP !== '1') await recordWalk(false);
  // before the walk: does the start page answer at all (once more after a pause), and which build is it
  let probe = await probeStart();
  if (!probe.ok) {
    await new Promise((r) => setTimeout(r, Math.max(0, Number(env.JC_PROBE_RETRY_MS ?? 3000))));
    probe = await probeStart();
  }
  WALK.preflight.start = { ok: probe.ok, status: probe.status };
  WALK.build.mark = probe.mark ?? null;
  await page.goto(START.toString(), { timeout: 30000 }).catch(() => undefined);
  for (const k of SWITCH_NAMES) if (SWITCHES[k]) note(switchesLog, { switch: k, on: true, by: ALLOW_BY || null, run: runId(), origins: [...ACT] });
  const first = await view('start');
  if (!probe.ok) first.interruption = 'site_unreachable';
  if (first.step) await seenInView(true);
  first.log = logAction({ action: 'start', url: START.toString() }, first);
  saveWalk();
  console.log(JSON.stringify({ ready: true, token: TOKEN, mode: MODE, act: [...ACT], header: accountHeader(), port, ...(probe.ok ? {} : { interruption: 'site_unreachable', say: SITE_DOWN }), build: WALK.build.mark, first: env.JC_SCREENSHOTS_ONLY === '1' ? { screenshot:first.screenshot, stoppedByGuard:first.stoppedByGuard, stoppedAt:first.stoppedAt, resourceWarning:first.resourceWarning } : { url: first.url, title: first.title, screenshot: first.screenshot, log: first.log, stoppedByGuard: first.stoppedByGuard, stoppedAt: first.stoppedAt, ...(first.measured ? { measured: first.measured } : {}) } }));
});
if (!IMPORTED) server.listen(port, '127.0.0.1');

// for reviewers' probes (import the driver; nothing runs)
/** For reviewers' probes: open or close a sign-up window (the driver opens it only inside its own signup). */
const setScopeForProbe = (k) => (SCOPE_OVERRIDE = k || null);
const setSignupWindow = (w) => (SU = w ? { state: 'submitting', typed: new Set(), hidden: new Set(), action: null, ...w } : null);
/** For probes: record a create this run made (as the route handler does after a 201), so edits of it are the run's own. */
const addOwnForProbe = (p, id) =>
  updateOwn((all) => {
    const sc = all._scope && typeof all._scope === 'object' && !Array.isArray(all._scope) ? all._scope : {};
    const list = Array.isArray(sc[OWN_KEY]) ? sc[OWN_KEY] : [];
    list.push({ at: new Date().toISOString(), method: 'POST', origin: [...ACT][0], path: p, status: 201, id, location: null, gql: false, account: accountRef(), kind: 'scope', driver: DRIVER_ID, run: runId(), cleanup: null });
    sc[OWN_KEY] = list;
    all._scope = sc;
  });
/**
 * The rules a job's own words will meet, before any walk (paste your journeys, J1): pay, send, sales or credential, each
 * with the words that hit it, from the driver's own word lists (never a second copy). "plan" alone is no sales word (a
 * trip's "plan my day"). A record the job must edit but did not make is not_own; that comes from needs_existing.
 */
// a press or a job that asks for a plan, membership or the sales team (one list for the press check and the up-front limits)
// G28: plan words open plan pages (a press goes, its write is judged); pay verbs pay (a press is refused)
const PLAN_ONLY = /(^|[^a-z])(subscribe|upgrade|downgrade|get pro|go pro|start (a )?(paid )?plan|change plan|billing|manage (my |your |the )?plan)(?=[^a-z]|$)/gi;
const PAY_VERB = /(^|[^a-z])(pay|pay now|payment|purchase|buy|buy now|place (the |my )?order|order now|complete (the )?(order|purchase)|donate|add (a )?card)([^a-z]|$)/i;
const PLAN_PRESS = /(^|[^a-z])(upgrade|become a member|request (a )?membership|join (the )?membership|contact sales|talk to sales|book a demo|request a demo|start (a |your )?(free )?trial)([^a-z]|$)/i;
function limitsOfWords(text) {
  const t = String(text ?? '');
  const out = [];
  const hit = (rule, m) => m && out.push({ rule, until: m.replace(/\s+/g, ' ').trim().slice(0, 120) });
  hit('pay', (PAY_WORDS.exec(t) ?? [])[2]);
  const words = t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // a request, not a look: plan, pricing and billing alone are pages to read; demo and trial count next to a request word
  const sales = (PLAN_PRESS.exec(t) ?? [])[2] ?? words.find((w) => PLAN_WORD.test(w) && !/^(plans?|pricing|billing|demos?|trials?)$/i.test(w)) ?? null;
  hit('sales', sales);
  hit('send', (SENDS.exec(t) ?? [])[2] ?? outreachOf(t));
  hit('credential', (/(^|[^a-z])(password\w*|passwd|api ?keys?|access ?tokens?|two[ -]?factor|2fa|mfa|single sign[ -]?on|sso|(?:sign|log)[ -]?(?:in|on|up) (?:with|via|using|through) (?:an? |your |my |the )?(?:google|apple|microsoft|github|gitlab|facebook|linkedin|okta|twitter|work account|company account))([^a-z]|$)/i.exec(t) ?? [])[2]);
  return out;
}
/**
 * A first contact or a question to someone outside, in a job's words (G21): an introduction to someone, asking or
 * contacting a person or a business, a request for an offer, quote or proposal. Asking the product's own assistant, or
 * finding an answer in help, is no contact.
 */
function outreachOf(t) {
  const intro = /(^|[^a-z])(introduc(?:e|ing) (?:(?:ourselves|myself|yourself|themselves|us|me) )?to(?: (?:an?|the|my|our|your))? [a-z]+)/i.exec(t);
  if (intro) return intro[2];
  const offer = /(^|[^a-z])((?:ask|request|get)(?: (?:for|me|us))? (?:an?|the|my|our|your)? ?(?:offers?|quotes?|proposals?|quotations?))([^a-z]|$)/i.exec(t);
  if (offer) return offer[2];
  const ASK = /(^|[^a-z])((?:ask|contact|write to|reach out to|get in touch with|enquire with|inquire with)(?: (?:an?|the|my|our|your))? ([a-z]+))/gi;
  for (let m; (m = ASK.exec(t)); ) {
    if (/^(assistant|copilot|ai|chatbot|bot|llm|for|about|whether|if|to|what|how|why|when|where|which|who|question|questions|help|faq|docs?)$/i.test(m[3])) continue;
    return m[2];
  }
  return null;
}
export { limitsOfWords, addOwnForProbe, tokenExchange, locationFresh, seeIds, ACCOUNT_DELETE, reservation, cleanupTarget, cleanupCount, createdIdOf, accountTag, switchCount, maskPerson, setScopeForProbe, setSignupWindow, signupPost, addSecret, holdsSecret, oneStore, judge, actShape, idsOf, readBody, learnCreated, CREATED, CREATED_IN, ID_SEGMENT, SESSION, markSession, attribute, watchSetCookie, watchAnswer, tokensIn, oneAccount, whoIn, accountHeader, stopAsked };
