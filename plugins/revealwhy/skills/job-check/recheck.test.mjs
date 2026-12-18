import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recheck, recheckTicket, watchReleases, watchTicket } from './recheck.mjs';
import { criteria } from './criteria.mjs';
function setup(t) {
  const folder = mkdtempSync(join(tmpdir(), 'check-release-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const step = {
    id: 'a',
    role: 'owner',
    goal: 'Share a report',
    success: ['Within two clicks without hints'],
    device: 'phone',
  };
  const site = 'https://owner.invalid';
  const input = { product: 'p', site, version: 1, checks: [{ journey: 'a', steps: [step] }] };
  const catalog = {
    productId: 'p',
    site,
    version: 1,
    roles: [{ id: 'owner', who: 'Publisher' }],
    jobs: [{ ...step, done_when: step.success }],
  };
  const adapter = {
    layer: 'server',
    revision: 'a',
    route: 'control',
    prepare: (s) => s,
    run: ({ attempt }) => ({ attempt, controls: true, matched: true }),
    cleanup() {},
  };
  return { folder, input, catalog, adapter, resolve: () => adapter, release: 'r1' };
}
test('Only supported evidence is inferred', (t) => {
  const o = setup(t);
  const r = criteria(o.input.checks[0].steps);
  assert.equal(r.limit, 2);
  assert.equal(r.unaided, true);
  assert.equal(r.kind, 'sharing');
  assert.equal(criteria([{ goal: 'Run', success: ['done'] }]).kind, 'review');
  assert.equal(criteria([{ goal: 'Share a report and submit a survey', success: [] }]).kind, 'review');
});
test('Retries use fresh state, deduplicate releases and invalidate changed roles', async (t) => {
  const o = setup(t);
  const [first] = await recheck(o);
  assert.equal(first.status, 'server evidence');
  assert.equal((await recheck(o))[0].reused, true);
  o.catalog.roles[0].who = 'Other';
  assert.notEqual((await recheck(o))[0].attempt, first.attempt);
  o.adapter.run = () => ({ matched: true, controls: true, attempt: first.attempt });
  assert.equal((await recheck({ ...o, release: 'r2' }))[0].status, 'incomplete');
});
test('Cleanup runs on setup failure and quarantine stops reuse', async (t) => {
  const o = setup(t);
  let n = 0;
  o.adapter.prepare = () => {
    throw Error();
  };
  o.adapter.cleanup = () => {
    n++;
    throw Error();
  };
  assert.equal((await recheck(o))[0].status, 'cleanup failed');
  assert.equal(n, 1);
  assert.equal((await recheck(o))[0].status, 'locked');
});
test('Release watcher runs on the next build without copying a new plan', async (t) => {
  const o = setup(t),
    file = join(o.folder, 'stamp'),
    controller = new AbortController(),
    runs = [];
  writeFileSync(file, 'build1');
  await watchReleases(o, {
    file,
    interval: 1000,
    signal: controller.signal,
    onBatch: ({ rows }) => {
      runs.push(rows[0].attempt);
      if (runs.length === 1) writeFileSync(file, 'build2');
      else controller.abort();
    },
  });
  assert.equal(new Set(runs).size, 2);
});
test('Only matching ticket closure triggers a repeat', async (t) => {
  const o = setup(t);
  const binding = {
    product: 'p',
    job: 'a',
    finding: 'f',
    importId: 'i',
    role: 'owner',
    devices: ['phone'],
    actor: 'agent',
    route: 'screen',
    target: 'github',
    ticketUrl: 'https://github.com/example/example/issues/7',
  };
  const ticket = { url: binding.ticketUrl, target: 'github', status: 'open', closed_at: '2026-01-03T00:00:00Z' };
  const read = async () => ({
    site: o.input.site,
    id: 'i',
    jobs: [{ id: 'a', kind: 'owner' }],
    findings: [
      {
        job_id: 'a',
        key: 'f',
        status: 'open',
        can_mark_fixed: true,
        attempt: { device: 'phone', route: 'screen', by: 'agent' },
        ticket,
      },
    ],
  });
  const run = async () => (await recheckTicket(o, { binding, read })).state;
  assert.equal(await run(), 'waiting');
  ticket.url = 'https://github.com/example/example/issues/8';
  assert.equal(await run(), 'mismatch');
  ticket.url = binding.ticketUrl;
  const result = await watchTicket(o, {
    binding,
    read,
    interval: 1000,
    onUpdate: () => {
      ticket.status = 'done';
    },
  });
  assert.equal(result.state, 'server evidence');
  assert.equal(await run(), 'already checked');
  binding.actor = 'simulation';
  assert.equal(await run(), 'mismatch');
});
