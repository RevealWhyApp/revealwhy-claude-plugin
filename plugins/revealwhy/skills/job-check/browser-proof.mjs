// Reviewed, trusted harnesses supply browser handles. A Studio plan contains no executable instructions.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const widths = new Map([
  ['computer', 1440],
  ['phone', 390],
  ['tablet', 768],
]);
const requireMatch = (ok) => {
  if (!ok) throw Error('Check scope or catalog changed. Pull the list and export the checks again.');
};
export function validateChecks(input, { site, productId, version, roles, jobs }) {
  requireMatch(
    new URL(site).protocol === 'https:' &&
      input.site === new URL(site).origin &&
      productId &&
      productId === input.product &&
      Number.isSafeInteger(version) &&
      version > 0 &&
      version === input.version &&
      Array.isArray(input.checks) &&
      input.checks.length,
  );
  const index = new Map(jobs.map((j) => [j.id, j]));
  requireMatch(index.size === jobs.length);
  const seen = new Set();
  return input.checks.map((check) => {
    let parent;
    const steps = check.steps.map((s) => {
      const j = index.get(s.id);
      requireMatch(
        j &&
          !j.archived &&
          j.chain?.after === parent &&
          roles.some((r) => r.id === j.role) &&
          widths.has(s.device) &&
          (!j.devices?.length || j.devices.includes(s.device)),
      );
      const step = {
        id: j.id,
        role: j.role,
        device: s.device,
        goal: j.goal,
        success: j.done_when,
        requires: j.chain?.what,
        transfer: j.chain?.gives,
        prerequisites: j.needs_existing,
        variants: j.variants,
        collaborators: j.collaborators,
        limits: j.limits,
        constraints: j.constraints,
      };
      requireMatch(isDeepStrictEqual(JSON.parse(JSON.stringify(step)), s));
      parent = j.id;
      return { ...step, width: widths.get(s.device) };
    });
    const key = JSON.stringify([parent, steps.map((s) => s.device)]);
    requireMatch(steps.length && parent === check.journey && !seen.has(key));
    seen.add(key);
    return { journey: parent, steps };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
    const list = read('.job-check/jobs.json'),
      scope = read('.job-check/jobs-version.json');
    const plan = validateChecks(read(process.argv[2]), {
      jobs: list.jobs,
      roles: list.roles,
      productId: scope.productId,
      version: scope.version,
      site: process.argv[3],
    });
    console.log(
      JSON.stringify({ checks: plan.length, steps: plan.reduce((sum, c) => sum + c.steps.length, 0), executed: false }),
    );
  } catch {
    console.error('Cannot verify plan. Check the trusted site, product, devices and current local catalog.');
    process.exitCode = 1;
  }
}

// A checkpoint is a single visible receipt. Explicitly require a fresh, private marker.
// No role names, record values, URLs, credentials or application text enter the result.
export function receiptSequence({ origin, route, steps, timeout = 5000 }) {
  if (
    new URL(origin).origin !== origin ||
    (!origin.startsWith('https://') && !origin.endsWith('.invalid')) ||
    !['original', 'control'].includes(route) ||
    !Array.isArray(steps) ||
    !steps.length ||
    steps.some((s) => !s.role || !widths.has(s.device)) ||
    !Number.isInteger(timeout) ||
    timeout < 200 ||
    timeout > 60000
  )
    throw Error('Invalid receipt plan');
  steps = structuredClone(steps);
  const attempt = randomUUID(),
    contexts = new Map(),
    events = [];
  let stopped = false,
    busy = false;
  const report = () => ({
    attempt,
    route,
    actor: 'agent',
    events: structuredClone(events),
    status: stopped
      ? 'unconfirmed'
      : events.length !== steps.length
        ? 'incomplete'
        : route === 'control'
          ? 'control only'
          : 'receipts observed',
  });
  let baseline;
  async function before({ page, role, marker, scope, ready }) {
    if (stopped || busy || baseline || events.length) throw Error('Start a new attempt');
    busy = true;
    try {
      if (
        typeof marker !== 'string' ||
        marker.trim().length < 8 ||
        page.viewportSize()?.width !== widths.get(steps[0].device) ||
        role !== steps[0].role ||
        new URL(page.url()).origin !== origin ||
        ready.page() !== page ||
        scope.page() !== page ||
        !(await ready.isVisible()) ||
        !(await scope.isVisible()) ||
        (await scope.getByText(marker, { exact: true }).count())
      )
        throw Error();
      baseline = { page, marker };
    } catch {
      stopped = true;
      throw Error('A ready screen without this marker is required');
    } finally {
      busy = false;
    }
  }
  async function observe({ page, role, marker, scope, ready, extra = [] }) {
    const step = steps[events.length];
    if (stopped || busy || !step) throw Error('Start a new attempt');
    busy = true;
    const finish = (reason) => {
      stopped = reason !== 'visible';
      events.push({ step: events.length + 1, device: step.device, reason });
      return report();
    };
    try {
      if (!baseline || (!events.length && page !== baseline.page)) return finish('missing baseline');
      const context = page.context();
      if (step.role !== role || (contexts.has(context) && contexts.get(context) !== role))
        return finish('wrong role context');
      contexts.set(context, role);
      if (
        typeof marker !== 'string' ||
        marker.trim().length < 8 ||
        !scope ||
        !ready ||
        [scope, ready, ...extra].some((l) => l.page() !== page)
      )
        return finish('invalid evidence');
      if (marker !== baseline.marker) return finish('different record');

      const end = performance.now() + timeout;
      let stable = false,
        reason = 'not ready';
      do {
        if (new URL(page.url()).origin !== origin || page.viewportSize()?.width !== widths.get(step.device))
          return finish('wrong target');
        const target = scope.getByText(marker, { exact: true });
        const counts = await Promise.all([ready, scope, target, ...extra].map((l) => l.count()));
        if (counts.some((n) => n > 1)) return finish('ambiguous');
        const visible = async (l) =>
          (await l.isVisible()) &&
          (await l.evaluate(
            (el) => {
              const box = el.getBoundingClientRect();
              const x = (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2;
              const y = (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2;
              return (
                el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                el.contains(document.elementFromPoint(x, y))
              );
            },
            undefined,
            { timeout: Math.max(1, end - performance.now()) },
          ));
        if (!counts[0] || !counts[1] || !(await visible(ready)) || !(await scope.isVisible())) reason = 'not ready';
        else if (counts.includes(0)) reason = 'missing evidence';
        else if (!(await visible(target)) || !(await Promise.all(extra.map(visible))).every(Boolean))
          reason = 'not exposed';
        else if (new URL(page.url()).origin !== origin || page.viewportSize()?.width !== widths.get(step.device))
          return finish('wrong target');
        else if (stable && performance.now() <= end) return finish('visible');
        else reason = 'unstable';
        stable = reason === 'unstable';
        await sleep(100);
      } while (performance.now() < end);
      return finish(reason);
    } catch {
      return finish('interrupted');
    } finally {
      busy = false;
    }
  }

  return { before, observe, report };
}
