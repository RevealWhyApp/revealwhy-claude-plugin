#!/usr/bin/env node
/**
 * job-check's product settings: <folder>/.job-check/product.json, in the product's repository or, for a product with no
 * repository of yours, in a folder you name (~/revealwhy-tests/<product>/). It holds settings and the NAMES of the
 * account variables, never a password, a key or any other secret value.
 *
 *   node product.mjs check [--dir <folder>]                 is the file there and well formed (names only)?
 *   node product.mjs env   [--dir <folder>] [--role <role>] [--only]
 *                                                         the driver's JC_* settings for a run (JSON), and which
 *                                                         account variables are set in this shell (names only); with
 *                                                         --only, also `start`: `env -i …` so the driver gets this
 *                                                         product's settings and named account variables, nothing else
 *   node product.mjs init  [--dir <folder>] --site <url> [--mode look|act] [--act-origins a,b] [--signin-origins a,b]
 *                          [--isolated] [--act-create a,b] [--role <role>=<USER_VAR>:<PASS_VAR> | --role <role>=account:<label>]…
 *                          [--test-addresses a,b] [--look-allow-post a,b] [--parent-types a,b] [--jobs <file>]
 *                                                         writes the file from your answers (refuses secret values)
 *
 * The file:
 *   { "version": 1, "site": "https://staging.example.com", "mode": "look",
 *     "act_origins": [], "signin_origins": [], "isolated": false,
 *     "roles": { "editor": { "account_env": ["EDITOR_USER", "EDITOR_PASS"] }, "admin": { "account": "admin" } },
 *     "act_create": ["memos", "trips"],
 *     "test_addresses": [], "look_allow_post": [], "parent_types": [], "jobs": "jobs.yaml" }
 */
import fs from 'node:fs';
import path from 'node:path';

const KEYS = ['version', 'site', 'mode', 'act_origins', 'signin_origins', 'isolated', 'roles', 'act_create', 'test_addresses', 'look_allow_post', 'parent_types', 'jobs'];
const VAR = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const LABEL = /^[A-Za-z0-9_-]{1,40}$/;
const ROLE = /^[A-Za-z0-9_-]{1,40}$/;

export const fileOf = (dir) => path.join(path.resolve(dir ?? process.cwd()), '.job-check', 'product.json');

const originOf = (s) => {
  const u = new URL(String(s));
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('not a plain http(s) address');
  return u.origin;
};

/** The file's problems (empty when it is well formed); never echoes a value that could be a secret. */
export function problemsOf(p) {
  const out = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['the file is not a JSON object'];
  for (const k of Object.keys(p)) if (!KEYS.includes(k)) out.push(`unknown key "${k.slice(0, 40)}" (a secret never goes in this file)`);
  if (p.version !== 1) out.push('version must be 1');
  try {
    const u = new URL(String(p.site));
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) out.push('site must be a plain http(s) address');
  } catch {
    out.push('site must be an address (https://…)');
  }
  if (p.mode !== undefined && !['look', 'act'].includes(p.mode)) out.push('mode is look or act');
  for (const k of ['act_origins', 'signin_origins']) {
    if (p[k] === undefined) continue;
    if (!Array.isArray(p[k])) out.push(`${k} is a list of addresses`);
    else
      for (const o of p[k])
        try {
          originOf(o);
        } catch {
          out.push(`${k}: "${String(o).slice(0, 60)}" is not a plain http(s) address`);
        }
  }
  if (p.mode === 'act' && !(Array.isArray(p.act_origins) && p.act_origins.length)) out.push('act mode needs act_origins: the addresses you name for acting');
  if (p.isolated !== undefined && typeof p.isolated !== 'boolean') out.push('isolated is true or false');
  for (const k of ['act_create', 'test_addresses', 'look_allow_post', 'parent_types']) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].every((x) => typeof x === 'string' && x.length <= 200 && !/\s/.test(x)))) out.push(`${k} is a list of words`);
  if (p.test_addresses?.some?.((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a))) out.push('test_addresses are e-mail addresses');
  if (p.jobs !== undefined && (typeof p.jobs !== 'string' || p.jobs.includes('\0'))) out.push('jobs is a file path');
  if (p.roles !== undefined) {
    if (!p.roles || typeof p.roles !== 'object' || Array.isArray(p.roles)) out.push('roles maps a role to its account');
    else
      for (const [r, a] of Object.entries(p.roles)) {
        if (!ROLE.test(r)) out.push(`role "${r.slice(0, 40)}" is a short word`);
        const ks = a && typeof a === 'object' ? Object.keys(a) : [];
        if (ks.some((k) => !['account_env', 'account'].includes(k))) out.push(`role ${r}: only account_env (two variable names) or account (a stored-account label); never a password or a key`);
        else if (a.account_env !== undefined) {
          if (!Array.isArray(a.account_env) || a.account_env.length !== 2 || !a.account_env.every((v) => typeof v === 'string' && VAR.test(v))) out.push(`role ${r}: account_env is two variable NAMES, e.g. ["EDITOR_USER", "EDITOR_PASS"]`);
        } else if (a.account !== undefined) {
          if (typeof a.account !== 'string' || !LABEL.test(a.account)) out.push(`role ${r}: account is a stored-account label (letters, digits, - and _)`);
        } else out.push(`role ${r}: give account_env or account`);
      }
  }
  return out;
}

export function readProduct(dir) {
  const f = fileOf(dir);
  if (!fs.existsSync(f)) return { missing: true, file: f };
  let p;
  try {
    p = JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return { file: f, problems: ['the file is not JSON'] };
  }
  return { file: f, product: p, problems: problemsOf(p) };
}

/** The driver's settings for one role (JSON, names only), and which of the role's variables this shell sets. */
export function envOf(p, role, dir, environ = process.env) {
  const env = { JC_START: p.site, JC_MODE: p.mode ?? 'look' };
  const list = (a) => (Array.isArray(a) && a.length ? a.join(',') : null);
  if (list(p.act_origins)) env.JC_ACT_ORIGINS = p.act_origins.map(originOf).join(',');
  if (list(p.signin_origins)) env.JC_SIGNIN_ORIGINS = p.signin_origins.map(originOf).join(',');
  if (p.isolated) env.JC_ISOLATED = '1';
  if (list(p.act_create)) env.JC_ACT_CREATE = list(p.act_create);
  if (list(p.test_addresses)) env.JC_TEST_ADDRESSES = list(p.test_addresses);
  if (list(p.look_allow_post)) env.JC_LOOK_ALLOW_POST = list(p.look_allow_post);
  if (list(p.parent_types)) env.JC_PARENT_TYPES = list(p.parent_types);
  const roles = p.roles ?? {};
  const name = role ?? Object.keys(roles)[0] ?? null;
  const a = name ? roles[name] : null;
  if (role && !a) return { error: `no role "${role}" in the product file (roles: ${Object.keys(roles).join(', ') || 'none'})` };
  const accounts = {};
  if (a?.account_env) {
    env.JC_ACCOUNT_ENV = `${a.account_env[0]}:${a.account_env[1]}`;
    for (const v of a.account_env) accounts[v] = environ[v] ? 'set' : 'missing';
  } else if (a?.account) env.JC_ACCOUNT = a.account;
  return { role: name, env, accounts, jobs: p.jobs ? path.resolve(path.resolve(dir ?? process.cwd()), p.jobs) : null };
}

// G1: what a driver started with `env -i` keeps besides the run's settings (by name, only those set in this shell)
// G10: the proxy and its CA too, or the driver reaches no site on a proxied machine
const KEEP = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ', 'NODE_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'JC_CHROMIUM', 'JC_USE_ENV_PROXY', 'JC_ACCOUNT_DIR', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
const sq = (v) => `'${String(v).split("'").join("'\\''")}'`;
/** The start of the driver's command line: a clean environment with this product's settings and only its own account
 * variables, passed by NAME ("$EDITOR_USER"): no value is read or written here, and nothing else in the shell goes along. */
export function startOf(e, environ = process.env) {
  const names = [...KEEP.filter((k) => environ[k] !== undefined), ...Object.keys(e.accounts)];
  return ['env -i', ...names.map((k) => `${k}="$${k}"`), ...Object.entries(e.env).map(([k, v]) => `${k}=${sq(v)}`)].join(' ');
}

// ───────────────────────────── command line ─────────────────────────────

// (run directly, through a link too: the real paths are compared)
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const isMain = !!process.argv[1] && real(process.argv[1]) === real(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const one = (k) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const many = (k) => args.flatMap((a, i) => (a === k && args[i + 1] !== undefined ? [args[i + 1]] : []));
  const out = (o, code = 0) => {
    process.stdout.write(JSON.stringify(o, null, 1) + '\n');
    process.exit(code);
  };
  const dir = one('--dir');
  const cmd = args[0];
  if (cmd === 'check') {
    const r = readProduct(dir);
    if (r.missing) out({ ok: false, missing: true, file: r.file, next: 'ask the setup questions, then write it with "product.mjs init"' }, 1);
    out({ ok: !r.problems.length, file: r.file, problems: r.problems }, r.problems.length ? 1 : 0);
  } else if (cmd === 'env') {
    const r = readProduct(dir);
    if (r.missing) out({ ok: false, missing: true, file: r.file }, 1);
    if (r.problems.length) out({ ok: false, file: r.file, problems: r.problems }, 1);
    const e = envOf(r.product, one('--role'), dir);
    if (e.error) out({ ok: false, error: e.error }, 1);
    out({ ok: true, file: r.file, ...e, ...(args.includes('--only') ? { start: startOf(e) } : {}) });
  } else if (cmd === 'init') {
    const csv = (k) => (one(k) ? one(k).split(',').map((s) => s.trim()).filter(Boolean) : undefined);
    const roles = {};
    for (const spec of many('--role')) {
      const m = /^([^=]+)=(?:account:(.+)|([^:]+):([^:]+))$/.exec(spec);
      if (!m) out({ ok: false, error: `--role ${spec.slice(0, 60)}: write <role>=<USER_VAR>:<PASS_VAR> or <role>=account:<label>` }, 1);
      roles[m[1]] = m[2] !== undefined ? { account: m[2] } : { account_env: [m[3], m[4]] };
    }
    const p = { version: 1, site: one('--site'), mode: one('--mode') ?? 'look', act_origins: csv('--act-origins') ?? [], signin_origins: csv('--signin-origins') ?? [], isolated: args.includes('--isolated'), roles, act_create: csv('--act-create') ?? [], test_addresses: csv('--test-addresses') ?? [], look_allow_post: csv('--look-allow-post') ?? [], parent_types: csv('--parent-types') ?? [], ...(one('--jobs') ? { jobs: one('--jobs') } : {}) };
    // a value that reads like a secret never goes in (a variable NAME like EDITOR_PASS is fine: it is a name)
    for (const [r, a] of Object.entries(roles)) for (const v of [...(a.account_env ?? []), a.account ?? '']) if (v && !(VAR.test(v) || LABEL.test(v))) out({ ok: false, error: `role ${r}: give variable names or a label, never a value` }, 1);
    const problems = problemsOf(p);
    if (problems.length) out({ ok: false, problems }, 1);
    const f = fileOf(dir);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(p, null, 2) + '\n');
    out({ ok: true, file: f, wrote: p });
  } else out({ ok: false, error: 'usage: product.mjs check|env|init [--dir <folder>] …' }, 2);
}
