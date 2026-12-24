#!/usr/bin/env node
/**
 * job-check's guard (a PreToolUse hook for Bash and Read).
 * - For everyone: the test account files (~/.job-check/*.account) and RevealWhy product keys (~/.job-check/keys/) are
 *   never read, by Read or by Bash.
 * - For the job-check-visitor helper: only the driver's own curl command, and only screenshots of a run.
 * Anything else passes through untouched to Claude Code's normal permissions.
 */
import fs from 'node:fs';
import path from 'node:path';

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let e = {};
  try {
    e = JSON.parse(raw || '{}');
  } catch {
    return deny('job-check guard: unreadable hook input');
  }
  const tool = e.tool_name;
  const input = e.tool_input ?? {};
  const cmd = String(input.command ?? '');
  const file = String(input.file_path ?? '');
  const ACCOUNT = /\.job-check\/[^/\s'"]*\.account\b|\.account(\s|$|['"])/;
  if (tool === 'Read' && ACCOUNT.test(file)) return deny('job-check: the test account file is read only by the browser driver');
  if (tool === 'Bash' && /\.job-check/.test(cmd) && /\.account\b/.test(cmd)) return deny('job-check: the test account file is read only by the browser driver');
  if ((tool === 'Read' && /\.job-check\/keys\//.test(file)) || (tool === 'Bash' && /\.job-check\/keys\b/.test(cmd))) return deny("job-check: RevealWhy product keys are read only by job-check's own scripts");
  const visitor = /(^|:)job-check-visitor$/.test(String(e.agent_type ?? ''));
  // the doctor asks "is the guard loaded?": a doctor command that passes here leaves the time (doctor.mjs reads it)
  if (!visitor && tool === 'Bash' && /(^|[\s/'"])doctor\.mjs(\s|['"]|$)/.test(cmd)) {
    try {
      const dir = path.join(process.env.HOME || '', '.job-check');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'guard.seen'), JSON.stringify({ at: Date.now() }));
    } catch {
      /* no home to write to: the doctor will ask for a restart */
    }
  }
  if (!visitor) return process.exit(0);
  // the one command a visitor may run: curl to the local driver, its JSON in single quotes (no shell expansion inside)
  const CURL = /^curl -s -H 'x-jc: [0-9a-f]{32}' 127\.0\.0\.1:\d{4,5}\/do -d '[^'\n\r]*'$/;
  if (tool === 'Bash') return CURL.test(cmd.trim()) ? allow() : deny("job-check visitor: only the driver's curl command is allowed");
  // screenshots live under <JC_OUT_DIR>/runs/ (default: <repo>/.job-check/runs/)
  // or in any folder the driver marked as a run (.job-check-run), so a cloud session needs no JC_OUT_DIR at start-up
  const root = process.env.JC_OUT_DIR ? process.env.JC_OUT_DIR.replace(/\/+$/, '') + '/runs/' : null;
  const marked = () => {
    let d = path.dirname(file);
    for (let i = 0; i < 2; i++, d = path.dirname(d)) if (fs.existsSync(path.join(d, '.job-check-run'))) return true;
    return false;
  };
  const inRuns = path.isAbsolute(file) && ((root ? file.startsWith(root) : /\/\.job-check\/runs\//.test(file)) || marked());
  if (tool === 'Read') return inRuns && /\.png$/i.test(file) && !file.includes('..') ? allow() : deny('job-check visitor: only screenshots of this run can be read');
  return process.exit(0);
});
function allow() {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'job-check visitor: the driver command' } }));
  process.exit(0);
}
function deny(why) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
  process.exit(0);
}
