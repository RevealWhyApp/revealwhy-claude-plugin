#!/usr/bin/env node
/**
 * job-check's doctor: is this machine ready for a walk? One green line, or the one thing to fix and its one action.
 *
 *   node doctor.mjs [--site <address>] [--browser <folder>] [--json]
 *
 * It checks, in this order, and stops at the first that fails:
 *   1. Node 18 or newer.
 *   2. The browser: Playwright resolves from a folder AND Chromium starts from it (it is started once, headless, and
 *      closed). When Playwright's own Chromium is missing but another is installed, that one is used.
 *   3. The guard: inside Claude Code, the plugin's hook saw this very command. It loads when Claude Code starts.
 *   4. The network: the site answers; or it will be reached through this machine's proxy; a proxy address that holds
 *      a user name or a password is never used.
 *   5. The RevealWhy sign-in: none is needed for a run that stays on this machine; an expired one is named.
 *
 * It installs nothing, changes nothing, and reads no account and no key.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const GUARD_STAMP = 'guard.seen';
const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** The first check that failed is the one thing to fix; with none, one line says what was checked. */
export function diagnose(checks) {
  const bad = checks.find((c) => !c.ok);
  if (!bad) return { ok: true, line: `✓ job-check is ready: ${checks.map((c) => c.say).join(', ')}.`, fix: null, checks };
  return { ok: false, line: `✗ ${bad.say}. ${bad.action}`, fix: { name: bad.name, what: bad.say, action: bad.action }, checks };
}

export function checkNode(version = process.versions.node) {
  const ok = Number(String(version).split('.')[0]) >= 18;
  return ok ? { name: 'node', ok, say: `Node ${version.split('.').slice(0, 2).join('.')}` } : { name: 'node', ok, say: `Node ${version} is too old`, action: 'Install Node 18 or newer, then run the doctor again.' };
}

const resolvePlaywright = (dir) => {
  try {
    return createRequire(path.join(dir, 'noop.js'))('playwright');
  } catch {
    return null;
  }
};
/** Chromiums that may already be on the machine, besides Playwright's own download. */
export function systemChromiums(environ = process.env) {
  const out = [environ.JC_CHROMIUM, environ.PLAYWRIGHT_BROWSERS_PATH && path.join(environ.PLAYWRIGHT_BROWSERS_PATH, 'chromium')];
  for (const dir of String(environ.PATH ?? '').split(path.delimiter)) for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) if (dir) out.push(path.join(dir, name));
  return out.filter(Boolean);
}

/** The folder a driver starts from and the Chromium it uses. Quick: nothing is started. */
export function findBrowser({ candidates, environ = process.env, resolve = resolvePlaywright, exists = fs.existsSync, dirExists = fs.existsSync, system = systemChromiums(environ) } = {}) {
  const found = [];
  for (const dir of candidates) {
    const pw = dirExists(dir) ? resolve(dir) : null;
    if (!pw) continue;
    let own = null;
    try {
      own = pw.chromium.executablePath();
    } catch {
      own = null;
    }
    if (environ.JC_CHROMIUM && exists(environ.JC_CHROMIUM)) return { dir, pw, chromium: environ.JC_CHROMIUM };
    // a folder whose Playwright has its own Chromium wins over one that needs another Chromium
    if (own && exists(own)) return { dir, pw, chromium: null };
    found.push({ dir, pw, own });
  }
  if (!found.length) return null;
  const other = system.find((p) => exists(p));
  return other ? { dir: found[0].dir, pw: found[0].pw, chromium: other } : { dir: found[0].dir, pw: found[0].pw, chromium: null, missing: found[0].own };
}

const realLaunch = async (chromium, options) => {
  const b = await chromium.launch({ headless: true, timeout: 20000, ...options });
  await b.close();
};
export async function checkBrowser({ candidates, environ = process.env, resolve, exists, dirExists, system, launch = realLaunch } = {}) {
  const found = findBrowser({ candidates, environ, ...(resolve ? { resolve } : {}), ...(exists ? { exists } : {}), ...(dirExists ? { dirExists } : {}), ...(system ? { system } : {}) });
  const install = `Say yes to the install, then run: node ${path.join(HERE, 'setup.mjs')} --yes (Playwright and Chromium, about 150 MB, into ${candidates[0]}).`;
  if (!found) return { name: 'browser', ok: false, say: 'The browser is not installed', action: install };
  if (found.missing !== undefined) return { name: 'browser', ok: false, say: `Playwright is in ${found.dir}, but its Chromium is not on this machine`, action: install };
  try {
    await launch(found.pw.chromium, found.chromium ? { executablePath: found.chromium } : {});
  } catch (e) {
    const why = String(e?.message ?? e).split('\n').find((l) => l.trim())?.trim().slice(0, 160) ?? 'no reason given';
    return { name: 'browser', ok: false, say: `Chromium did not start (${why})`, action: /shared object|lib\w+\.so/.test(why) ? `Install its system libraries: cd ${found.dir} && npx playwright install-deps chromium` : install };
  }
  return { name: 'browser', ok: true, say: 'Chromium starts', data: { dir: found.dir, chromium: found.chromium } };
}

/** Inside Claude Code the plugin's hook stamps every doctor command it lets through; a fresh stamp means it is loaded. */
export function checkGuard({ environ = process.env, home = environ.HOME || os.homedir(), now = Date.now() } = {}) {
  if (environ.CLAUDECODE !== '1') return { name: 'guard', ok: true, say: 'no guard needed outside Claude Code' };
  let at = 0;
  try {
    at = Number(JSON.parse(fs.readFileSync(path.join(home, '.job-check', GUARD_STAMP), 'utf8')).at) || 0;
  } catch {
    at = 0;
  }
  return now - at >= 0 && now - at < 120_000
    ? { name: 'guard', ok: true, say: 'guard on' }
    : { name: 'guard', ok: false, say: 'The plugin\'s guard is not loaded in this session', action: 'Restart Claude Code once, then ask for the doctor again. Until then no test account is used.' };
}

const local = (site) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(site).hostname);
export async function checkNetwork({ site, environ = process.env, fetcher = fetch } = {}) {
  const raw = environ.HTTPS_PROXY || environ.https_proxy || '';
  let proxy = null;
  if (raw) {
    try {
      proxy = new URL(raw);
    } catch {
      return { name: 'network', ok: false, say: 'HTTPS_PROXY is not an address', action: 'Correct or unset HTTPS_PROXY in the shell that starts Claude Code.' };
    }
  }
  const viaProxy = !!proxy && !(site && local(site));
  if (viaProxy && (proxy.username || proxy.password)) return { name: 'network', ok: false, say: 'This machine\'s proxy address holds a user name or a password, which the browser never uses', action: 'Point HTTPS_PROXY at a proxy without credentials in it, or run from a network that needs none.' };
  if (!site) return { name: 'network', ok: true, say: viaProxy ? 'network through this machine\'s proxy' : 'network direct', data: { proxy: viaProxy } };
  try {
    await fetcher(site, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    return { name: 'network', ok: true, say: 'the site answers', data: { proxy: viaProxy } };
  } catch {
    if (viaProxy) return { name: 'network', ok: true, say: 'the site is reached through this machine\'s proxy (the run sets it)', data: { proxy: true } };
    return { name: 'network', ok: false, say: `${new URL(site).origin} did not answer`, action: 'Start the site or correct its address, then run the doctor again.' };
  }
}

/** From `connect.mjs status`. A run that stays on this machine needs no sign-in. */
export function checkSignIn(status) {
  if (!status?.linked) return { name: 'sign-in', ok: true, say: 'not connected to RevealWhy, so results stay on this machine' };
  if (status.connected) return { name: 'sign-in', ok: true, say: `signed in to RevealWhy for "${status.productName ?? 'this product'}"` };
  return { name: 'sign-in', ok: false, say: `The RevealWhy sign-in for "${status.productName ?? 'this product'}" ${status.expired ? 'has expired' : 'is not on this machine'}`,
    action: `Sign in again: node ${path.join(HERE, 'connect.mjs')} start --journeys, and approve the link it shows.` };
}

/** The folders a driver may start from, in order: the one named, job-check's own, this folder, the plugin's, home. */
export const browserCandidates = ({ named, environ = process.env, home = environ.HOME || os.homedir(), cwd = process.cwd() } = {}) =>
  [...new Set([named, path.join(home, '.job-check', 'browser'), cwd, HERE, home].filter(Boolean).map((d) => path.resolve(d)))];

export async function doctor({ site, browser, environ = process.env, cwd = process.cwd() } = {}) {
  const checks = [checkNode()];
  if (checks.at(-1).ok) checks.push(await checkBrowser({ candidates: browserCandidates({ named: browser, environ, cwd }), environ }));
  if (checks.at(-1).ok) checks.push(checkGuard({ environ }));
  if (checks.at(-1).ok) checks.push(await checkNetwork({ site, environ }));
  if (checks.at(-1).ok) {
    let status = null;
    try {
      status = JSON.parse(spawnSync(process.execPath, [path.join(HERE, 'connect.mjs'), 'status'], { cwd, env: environ, encoding: 'utf8', timeout: 15000 }).stdout);
    } catch {
      status = null;
    }
    checks.push(checkSignIn(status));
  }
  return diagnose(checks);
}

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
  const d = await doctor({ site: one('--site'), browser: one('--browser') });
  process.stdout.write((args.includes('--json') ? JSON.stringify({ ok: d.ok, line: d.line, fix: d.fix, checks: d.checks.map(({ name, ok, say, data }) => ({ name, ok, say, ...(data ? { data } : {}) })) }, null, 1) : d.line) + '\n');
  process.exit(d.ok ? 0 : 1);
}
