// Only the trusted host supplies adapters. Never interpret a catalog field as code.
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  rmSync,
  existsSync,
  rmdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { receiptSequence, validateChecks } from './browser-proof.mjs';
import { criteria } from './criteria.mjs';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function write(path, value) {
  const tmp = path + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, path);
}
export async function recheck({ catalog, input, release, folder, resolve, trigger = 'release' }) {
  if (!release || typeof release !== 'string' || release.length > 160 || !trigger || typeof trigger !== 'string')
    throw Error('Missing release or event');
  const checks = validateChecks(input, catalog);
  mkdirSync(folder, { mode: 0o700, recursive: true });
  const rows = [];
  for (const check of checks) {
    const rule = criteria(check.steps);
    const adapter = rule.kind === 'review' ? null : resolve(check, rule);
    const scope = { journey: check.journey, devices: check.steps.map((s) => s.device), kind: rule.kind };
    if (
      !adapter?.revision ||
      !['server', 'browser'].includes(adapter.layer) ||
      !['original', 'control'].includes(adapter.route)
    ) {
      rows.push({ ...scope, status: 'needs setup' });
      continue;
    }
    const key = hash([
      input.site,
      input.product,
      check,
      check.steps.map((s) => catalog.roles.find((r) => r.id === s.role)?.who),
      rule,
      adapter.revision,
      adapter.layer,
      adapter.route,
      'agent',
    ]);
    const event = hash([key, release, trigger]);
    const path = join(folder, event + '.json'),
      latest = join(folder, key + '.latest'),
      lock = join(folder, key + '.lock');
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      rows.push({ ...scope, status: 'locked' });
      continue;
    }
    try {
      if (existsSync(path)) {
        const saved = JSON.parse(readFileSync(path, 'utf8'));
        if (saved.key !== key || saved.event !== event) throw Error('Invalid local history');
        rows.push({ ...saved, reused: true });
        continue;
      }
      const previous = existsSync(latest) ? JSON.parse(readFileSync(latest, 'utf8')) : null;
      const attempt = randomUUID();
      const dir = mkdtempSync(join(folder, 'private-'));
      let status = 'incomplete',
        phase = 'prepare',
        state;
      try {
        const sequence =
          adapter.layer === 'browser'
            ? receiptSequence({ origin: adapter.origin, steps: check.steps, route: adapter.route })
            : undefined;
        state = await adapter.prepare({ attempt, dir, check, rule, sequence });
        phase = 'check';
        const proof = await adapter.run(state);
        const receipts = sequence?.report();
        if (proof?.attempt === attempt) {
          if (proof.controls === true && proof.matched === true && !proof.contradiction) {
            status =
              adapter.layer === 'server'
                ? 'server evidence'
                : adapter.route === 'control'
                  ? 'control only'
                  : proof.fresh === true &&
                      receipts?.status === 'receipts observed' &&
                      receipts.route === 'original' &&
                      receipts.events?.length === check.steps.length &&
                      receipts.events.every((e, i) => e.device === check.steps[i].device && e.reason === 'visible') &&
                      proof.criteriaMet === true &&
                      (!rule.unaided || proof.unaided === true) &&
                      (rule.limit === null ||
                        (Number.isSafeInteger(proof.clicks) && proof.clicks >= 0 && proof.clicks <= rule.limit))
                    ? 'observed'
                    : 'incomplete';
          } else if (
            proof.controls === true &&
            proof.fresh === true &&
            proof.matched === false &&
            proof.contradiction === true &&
            receipts?.status === 'receipts observed' &&
            adapter.route === 'original' &&
            adapter.layer === 'browser'
          )
            status = 'contradiction';
        }
      } catch {
        status = 'incomplete';
      } finally {
        try {
          await adapter.cleanup(state, { attempt, dir });
          rmSync(dir, { recursive: true, force: true });
        } catch {
          phase = 'cleanup';
          status = 'cleanup failed';
        }
      }
      const comparison =
        previous?.key === key && previous.status === 'contradiction' && status === 'observed'
          ? 'review possible fix'
          : previous?.key === key && previous.status === 'observed' && status === 'contradiction'
            ? 'regression'
            : 'no verified change';
      const row = {
        ...scope,
        key,
        event,
        attempt,
        layer: adapter.layer,
        route: adapter.route,
        status,
        comparison,
        phase: status === 'incomplete' || status === 'cleanup failed' ? phase : 'done',
      };
      if (status === 'cleanup failed') {
        write(join(lock, 'failure.json'), row);
        rows.push(row);
        break;
      }
      if (status !== 'incomplete') {
        write(path, row);
        write(latest, row);
      }
      rows.push(row);
    } finally {
      if (!existsSync(join(lock, 'failure.json'))) rmdirSync(lock);
    }
  }
  return rows;
}

// A trusted local release pipeline atomically replaces this file after preparing
// its disposable snapshot. No commands, adapter paths or URLs come from the file.
export async function watchReleases(options, { file, interval = 30000, signal, onBatch = () => {} }) {
  const { setTimeout: pause } = await import('node:timers/promises');
  let last;
  while (!signal?.aborted) {
    if (existsSync(file)) {
      const release = readFileSync(file, 'utf8').trim();
      if (!/^[a-zA-Z0-9._-]{1,120}$/.test(release)) throw Error('Invalid release identifier');
      if (release !== last) {
        const rows = await recheck({ ...options, release });
        await onBatch({ release, rows });
        if (rows.some((r) => r.status === 'cleanup failed')) throw Error('Check the isolated state before continuing');
        if (!rows.some((r) => r.status === 'locked' || r.status === 'incomplete')) last = release;
      }
    }
    if (!signal?.aborted)
      await pause(Math.max(1000, interval), undefined, { signal }).catch((e) => {
        if (e.name !== 'AbortError') throw e;
      });
  }
}

// Use a trusted job-import reader, bound to the exact product and import.
// A ticket transition schedules a recheck. The result remains local.
export async function recheckTicket(options, { binding, read }) {
  const { product, importId, job, finding, devices, role, route, actor, target, ticketUrl } = binding;
  const data = await read();
  const item = data.findings.find((f) => f.key === finding && f.job_id === job);
  const candidates = options.input.checks.filter(
    (c) => c.journey === job && JSON.stringify(c.steps.map((s) => s.device)) === JSON.stringify(devices),
  );
  if (
    !finding ||
    !job ||
    !['github', 'notion'].includes(target) ||
    !ticketUrl ||
    item?.ticket?.url !== ticketUrl ||
    !importId ||
    data.id !== importId ||
    product !== options.input.product ||
    new URL(data.site).origin !== options.input.site ||
    candidates.length !== 1 ||
    !data.jobs.some((j) => j.id === job && j.kind === role && j.checked !== false) ||
    !item ||
    item.checked === false ||
    candidates[0].steps.at(-1).role !== role ||
    item.attempt?.device !== devices.at(-1) ||
    actor !== 'agent' ||
    item.attempt.by !== actor ||
    route !== 'screen' ||
    item.attempt.route !== route ||
    item.ticket?.target !== target
  )
    return { state: 'mismatch' };
  if (
    item.status !== 'open' ||
    item.ticket.status !== 'done' ||
    !item.can_mark_fixed ||
    !Number.isFinite(Date.parse(item.ticket.closed_at))
  )
    return { state: 'waiting' };
  const trigger = hash([importId, finding, job, target, ticketUrl, item.ticket.closed_at]);
  const rows = await recheck({ ...options, input: { ...options.input, checks: candidates }, trigger });
  return { state: rows[0]?.reused ? 'already checked' : rows[0]?.status, rows };
}

export async function watchTicket(options, { binding, signal, onUpdate = () => {}, read, interval = 60000 }) {
  const { setTimeout: pause } = await import('node:timers/promises');
  const get = read ?? (async () => (await import('./connect.mjs')).readRecheckImport(binding, options.input.version));
  while (!signal?.aborted) {
    const result = await recheckTicket(options, { binding, read: get });
    await onUpdate(result);
    if (result.state !== 'waiting' || signal?.aborted) return result;
    await pause(Math.max(1000, interval), undefined, { signal }).catch((e) => {
      if (e.name !== 'AbortError') throw e;
    });
  }
}
