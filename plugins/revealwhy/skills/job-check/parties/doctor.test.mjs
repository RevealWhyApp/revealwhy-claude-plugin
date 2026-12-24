import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diagnose, checkNode, checkBrowser, checkGuard, checkNetwork, checkSignIn, GUARD_STAMP } from './doctor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-'));
const good = [
  { name: 'node', ok: true, say: 'Node 22.24' },
  { name: 'browser', ok: true, say: 'Chromium starts' },
  { name: 'guard', ok: true, say: 'guard on' },
  { name: 'network', ok: true, say: 'network direct' },
  { name: 'sign-in', ok: true, say: 'not connected, results stay here' },
];

test('all well: one green line', () => {
  const d = diagnose(good);
  assert.equal(d.ok, true);
  assert.equal(d.line, '✓ job-check is ready: Node 22.24, Chromium starts, guard on, network direct, not connected, results stay here.');
  assert.equal(d.fix, null);
  assert.ok(!d.line.includes('\n'));
});

test('something wrong: the one thing to fix and its one action, the first in order, nothing else', () => {
  const d = diagnose(good.map((c) => (c.name === 'guard' ? { ...c, ok: false, say: 'The guard is not loaded', action: 'Restart Claude Code once.' } : c.name === 'sign-in' ? { ...c, ok: false, say: 'expired', action: 'Sign in again.' } : c)));
  assert.equal(d.ok, false);
  assert.equal(d.line, '✗ The guard is not loaded. Restart Claude Code once.');
  assert.deepEqual(d.fix, { name: 'guard', what: 'The guard is not loaded', action: 'Restart Claude Code once.' });
});

test('node: 18 or newer', () => {
  assert.equal(checkNode('22.24.0').ok, true);
  const old = checkNode('16.20.2');
  assert.equal(old.ok, false);
  assert.match(old.action, /Node 18/);
});

test('browser: Playwright that resolves is not enough, Chromium must start', async () => {
  const pw = (exe) => ({ chromium: { executablePath: () => exe } });
  const base = { candidates: ['/a', '/b'], environ: {}, exists: (p) => p === '/sys/chromium', dirExists: () => true };
  // nothing resolves anywhere
  const none = await checkBrowser({ ...base, resolve: () => null, launch: async () => {} });
  assert.equal(none.ok, false);
  assert.match(none.action, /setup\.mjs --yes/);
  // resolves in /b, its own Chromium is missing, and no other Chromium is on the machine
  const missing = await checkBrowser({ ...base, resolve: (d) => (d === '/b' ? pw('/gone/chrome') : null), launch: async () => {}, system: [] });
  assert.equal(missing.ok, false);
  assert.match(missing.say, /Chromium/);
  // the same, but a Chromium is installed elsewhere: it is used, and the run is told so
  const launched = [];
  const other = await checkBrowser({ ...base, resolve: (d) => (d === '/b' ? pw('/gone/chrome') : null), launch: async (_c, o) => launched.push(o), system: ['/sys/chromium'] });
  assert.equal(other.ok, true);
  assert.deepEqual(other.data, { dir: '/b', chromium: '/sys/chromium' });
  assert.equal(launched[0].executablePath, '/sys/chromium');
  // it is found but does not start
  const dead = await checkBrowser({ ...base, resolve: () => pw('/sys/chromium'), launch: async () => { throw new Error('libnss3.so: cannot open shared object file'); } });
  assert.equal(dead.ok, false);
  assert.match(dead.say, /did not start/);
  assert.match(dead.say, /libnss3/);
});

test('guard: loaded when its stamp for this very command is fresh; a restart is the one action otherwise', () => {
  const home = tmp();
  const now = Date.now();
  assert.equal(checkGuard({ environ: {}, home, now }).ok, true); // a plain terminal has no helpers to keep in bounds
  const off = checkGuard({ environ: { CLAUDECODE: '1' }, home, now });
  assert.equal(off.ok, false);
  assert.match(off.action, /Restart Claude Code once/);
  fs.mkdirSync(path.join(home, '.job-check'), { recursive: true });
  fs.writeFileSync(path.join(home, '.job-check', GUARD_STAMP), JSON.stringify({ at: now - 2000 }));
  assert.equal(checkGuard({ environ: { CLAUDECODE: '1' }, home, now }).ok, true);
  fs.writeFileSync(path.join(home, '.job-check', GUARD_STAMP), JSON.stringify({ at: now - 3600_000 }));
  assert.equal(checkGuard({ environ: { CLAUDECODE: '1' }, home, now }).ok, false);
});

test('the guard itself leaves that stamp when it lets a doctor command through, and only then', () => {
  const home = tmp();
  const guard = path.join(here, '..', '..', '..', 'scripts', 'visitor-guard.mjs');
  const run = (command) => spawnSync('node', [guard], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), env: { ...process.env, HOME: home }, encoding: 'utf8' });
  const stamp = path.join(home, '.job-check', GUARD_STAMP);
  assert.equal(run('ls -la').status, 0);
  assert.equal(fs.existsSync(stamp), false);
  const r = run(`node ${path.join(here, 'doctor.mjs')} --site http://127.0.0.1:8085`);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, ''); // it decides nothing about the command: Claude Code's own permissions still apply
  assert.ok(Date.now() - JSON.parse(fs.readFileSync(stamp, 'utf8')).at < 5000);
  assert.equal(checkGuard({ environ: { CLAUDECODE: '1' }, home, now: Date.now() }).ok, true);
});

test('network: a site that answers; a proxy the driver would refuse; a site that does not answer', async () => {
  const up = async () => ({ status: 200 });
  const down = async () => { throw new Error('ECONNREFUSED'); };
  assert.equal((await checkNetwork({ site: 'http://127.0.0.1:8085', environ: {}, fetcher: up })).say, 'the site answers');
  const creds = await checkNetwork({ site: 'https://staging.example.com', environ: { HTTPS_PROXY: 'http://user:pw@proxy:8080' }, fetcher: up });
  assert.equal(creds.ok, false);
  assert.ok(!JSON.stringify(creds).includes('pw@'));
  const viaProxy = await checkNetwork({ site: 'https://staging.example.com', environ: { HTTPS_PROXY: 'http://proxy:8080' }, fetcher: down });
  assert.equal(viaProxy.ok, true);
  assert.match(viaProxy.say, /proxy/);
  assert.equal(viaProxy.data.proxy, true);
  const dead = await checkNetwork({ site: 'http://127.0.0.1:9', environ: { HTTPS_PROXY: 'http://proxy:8080' }, fetcher: down });
  assert.equal(dead.ok, false);
  assert.match(dead.action, /Start the site/);
});

test('sign-in: local runs need none; an expired one is the thing to fix', () => {
  assert.equal(checkSignIn({ ok: true, linked: false, connected: false }).ok, true);
  assert.match(checkSignIn({ ok: true, linked: false, connected: false }).say, /stay on this machine/);
  assert.match(checkSignIn({ ok: true, linked: true, connected: true, productName: 'Atlas' }).say, /Atlas/);
  const expired = checkSignIn({ ok: true, linked: true, connected: false, productName: 'Atlas', expired: true });
  assert.equal(expired.ok, false);
  assert.match(expired.action, /connect\.mjs start/);
});
