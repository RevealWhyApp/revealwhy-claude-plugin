#!/usr/bin/env node
/**
 * job-check's one setup step. It checks Node, the browser (Playwright and Chromium in a folder OUTSIDE your
 * repository, ~/.job-check/browser by default), the guard and, given a product folder, that the account variables its
 * product file names are set in this shell (names only, never values). It installs nothing unless you pass --yes after
 * the user said yes.
 *
 *   node setup.mjs [--browser <folder>] [--product <folder>] [--yes]
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readProduct, envOf } from './product.mjs';

const args = process.argv.slice(2);
const one = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const home = process.env.HOME || os.homedir();
const browser = path.resolve((one('--browser') ?? path.join(home, '.job-check', 'browser')).replace(/^~(?=\/)/, home));
const yes = args.includes('--yes');
const report = { ok: true, steps: [] };
const step = (name, ok, say, extra = {}) => {
  report.steps.push({ name, ok, say, ...extra });
  if (!ok) report.ok = false;
};

// 1. Node 18 or newer
const major = Number(process.versions.node.split('.')[0]);
step('node', major >= 18, major >= 18 ? `Node ${process.versions.node}` : `Node ${process.versions.node} is too old: install Node 18 or newer`);

// 2. the browser, outside the repository
// G4: where Playwright is found from that folder (its own node_modules, a parent's, or a global one), or null
const playwrightAt = () => {
  try {
    return path.dirname(createRequire(path.join(browser, 'noop.js')).resolve('playwright/package.json'));
  } catch {
    return null;
  }
};
const hasPlaywright = () => !!playwrightAt();
const inside = (dir, root) => dir === root || dir.startsWith(root + path.sep);
const inRepo = (() => {
  for (let d = browser; d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return d;
  return null;
})();
if (inRepo) step('browser', false, `${browser} is inside a repository (${inRepo}): choose a folder outside it with --browser`);
else if (hasPlaywright()) {
  // say truthfully which Playwright was found: in the folder, or somewhere else (start the driver where it resolves)
  const at = playwrightAt();
  const own = fs.existsSync(browser) && inside(at, browser);
  step('browser', true, own ? `Playwright is ready in ${browser}` : `Playwright was found at ${at}, not in ${browser}: start the driver from a folder where it resolves (${fs.existsSync(browser) ? browser : path.dirname(at)})`, { folder: own ? browser : path.dirname(at), found: at });
}
else if (!yes) {
  report.ok = false;
  report.steps.push({ name: 'browser', ok: false, ask: true, say: `Playwright and Chromium are not installed. Ask the user, then run this again with --yes: it installs them into ${browser} (about 150 MB, outside any repository).`, folder: browser });
} else {
  fs.mkdirSync(browser, { recursive: true });
  if (!fs.existsSync(path.join(browser, 'package.json'))) fs.writeFileSync(path.join(browser, 'package.json'), JSON.stringify({ name: 'job-check-browser', private: true }, null, 2) + '\n');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const a = spawnSync(npm, ['install', '--no-audit', '--no-fund', 'playwright'], { cwd: browser, stdio: 'inherit' });
  const b = a.status === 0 ? spawnSync(npx, ['playwright', 'install', 'chromium'], { cwd: browser, stdio: 'inherit' }) : { status: 1 };
  step('browser', a.status === 0 && b.status === 0 && hasPlaywright(), a.status === 0 && b.status === 0 ? `installed Playwright and Chromium into ${browser}` : 'the install failed: see the lines above', { folder: browser });
}

// 3. the guard: loaded only when Claude Code starts
step('guard', true, 'If the plugin was installed in this session, restart Claude Code once so its guard (which keeps the test account file and the helpers in bounds) is loaded.');

// 4. the account variables a product file names (names only)
const dir = one('--product');
if (dir) {
  const r = readProduct(dir);
  if (r.missing) step('product', false, `no product file at ${r.file}: the job-check skill asks its questions and writes it`);
  else if (r.problems.length) step('product', false, `the product file has problems: ${r.problems.join('; ')}`);
  else {
    const missing = [];
    for (const role of Object.keys(r.product.roles ?? {})) {
      const e = envOf(r.product, role, dir);
      for (const [v, s] of Object.entries(e.accounts)) if (s === 'missing') missing.push(`${v} (${role})`);
      if (e.env.JC_ACCOUNT && !fs.existsSync(path.join(process.env.JC_ACCOUNT_DIR ?? path.join(home, '.job-check'), `${e.env.JC_ACCOUNT}.account`))) missing.push(`stored account "${e.env.JC_ACCOUNT}" (${role})`);
    }
    step('accounts', !missing.length, missing.length ? `not set in this shell: ${missing.join(', ')}. Set them in your shell (never in the chat), then start Claude Code from that shell.` : 'every account variable the product file names is set (values not read)');
  }
}

process.stdout.write(JSON.stringify(report, null, 1) + '\n');
process.exit(report.ok ? 0 : 1);
