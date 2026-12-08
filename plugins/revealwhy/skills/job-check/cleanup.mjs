#!/usr/bin/env node
/**
 * job-check cleanup after a crash (the account model, step 5): resumes the cleanup of what a run made.
 *   node cleanup.mjs --out <a driver's JC_OUT folder> [--own <own-ids.json>] [--run-dir <JC_RUN_DIR>]
 * It starts the driver again with that run's settings (run.json; the account is passed again by its variable names in
 * this shell's environment, never stored), asks it to clean up every record not yet done, and prints the summary.
 * Accounts this run signed up cannot be signed into after a crash (their passwords lived in memory only): they and
 * their records go on the owner's list, marked "signed up by RevealWhy, password lost in crash".
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = opt('--out');
if (!out || !fs.existsSync(path.join(out, 'run.json'))) {
  console.log(JSON.stringify({ ok: false, error: 'give --out <a driver run folder> (with its run.json)' }));
  process.exit(2);
}
const runEnv = JSON.parse(fs.readFileSync(path.join(out, 'run.json'), 'utf8'));
// the given account's variable NAMES (the values come from this shell's environment); the driver deletes only records
// whose account tag matches the account it signs in as, so another account deletes nothing and lists everything
let accountEnv = {};
try {
  accountEnv = JSON.parse(fs.readFileSync(path.join(out, 'account-env.json'), 'utf8'));
} catch {
  accountEnv = {};
}
const driver = path.join(path.dirname(fileURLToPath(import.meta.url)), 'driver.mjs');
const env = {
  ...process.env,
  ...Object.fromEntries(Object.entries(runEnv).filter(([k]) => /^JC_/.test(k))),
  ...(accountEnv.JC_ACCOUNT_ENV && /^[A-Za-z_][A-Za-z0-9_]*:[A-Za-z_][A-Za-z0-9_]*$/.test(accountEnv.JC_ACCOUNT_ENV) ? { JC_ACCOUNT_ENV: accountEnv.JC_ACCOUNT_ENV } : {}),
  JC_OUT: path.resolve(out, 'cleanup'),
  JC_CLEANUP_ALL: '1',
  JC_MEASURE: 'off',
  ...(opt('--own') ? { JC_OWN_IDS: path.resolve(opt('--own')) } : { JC_OWN_IDS: process.env.JC_OWN_IDS ?? path.join(path.dirname(path.resolve(out)), 'own-ids.json') }),
  ...(opt('--run-dir') ? { JC_RUN_DIR: path.resolve(opt('--run-dir')) } : {}),
  JC_SIGNUP: '0', // no new accounts while cleaning up
};
const c = spawn(process.execPath, [driver], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let buf = '';
const ready = await new Promise((res) => {
  const t = setTimeout(() => res(null), 60000);
  c.stdout.on('data', (b) => {
    buf += b;
    const line = buf.split('\n').find((l) => l.startsWith('{'));
    if (line) {
      try {
        clearTimeout(t);
        res(JSON.parse(line));
      } catch {
        /* partial */
      }
    }
  });
  c.on('exit', () => res(null));
});
if (!ready?.ready) {
  console.log(JSON.stringify({ ok: false, error: `the driver did not start: ${ready?.error ?? buf.slice(0, 200)}` }));
  c.kill();
  process.exit(2);
}
const d = async (a) => JSON.parse(await (await fetch(`http://127.0.0.1:${ready.port}/do`, { method: 'POST', headers: { 'x-jc': ready.token }, body: JSON.stringify(a) })).text());
const r = await d({ action: 'cleanup' });
await d({ action: 'stop', noCleanup: true }).catch(() => undefined);
console.log(JSON.stringify({ ok: true, cleanup: r.cleanup }));
setTimeout(() => process.exit(0), 300);
