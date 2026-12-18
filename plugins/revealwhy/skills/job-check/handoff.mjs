import { createHmac, randomBytes } from "node:crypto";

// One trace per attempt. Pass the same opaque trace to the receiving observer.
// Call on the actual screen, never substitute the plan for an observed value.
export function behaviorRecorder(plan, context) {
  for (const field of [
    "site",
    "release",
    "plan",
    "device",
    "engine",
    "locale",
    "variant",
    "route",
  ]) {
    if (!plan[field] || plan[field] !== context[field])
      throw Error("New plan required for " + field);
  }
  if (
    !["simulation", "agent"].includes(context.source) ||
    !context.actor ||
    !context.trace
  )
    throw Error("Use an agent or simulation trace");
  const { site, release, plan: key, source, actor, trace } = context;
  const stamp = () => ({
    site,
    release,
    plan: key,
    source,
    actor,
    trace,
    at: new Date().toISOString(),
  });
  return {
    observation({ grades = {}, first, expectation, doubt }) {
      if (plan.frame && (grades.completion || grades.expectationMatch))
        throw Error("Screenshot only");
      return { ...stamp(), kind: "run", grades, first, expectation, doubt };
    },
    handoff({
      edge,
      side,
      entity,
      recipient,
      role,
      screen,
      facts = {},
      evidence,
      nextUnderstood,
      media,
      capture,
    }) {
      const t = plan.transitions.find((t) => t.id === edge);
      if (
        !t ||
        !["departure", "arrival", "missing"].includes(side) ||
        !entity ||
        !recipient ||
        !role ||
        !screen ||
        !evidence
      )
        throw Error("Incomplete observation");
      if (Object.keys(facts).some((k) => !t.carry.includes(k)))
        throw Error("Unplanned fact");
      return {
        ...stamp(),
        kind: "edge",
        edge,
        side,
        entity,
        recipient,
        role,
        screen,
        facts,
        evidence,
        nextUnderstood,
        ...(media ? { media } : {}),
        ...(capture ? { capture } : {}),
      };
    },
  };
}

// Use the same random 32-byte key in the observers for ONE walk. Never upload the key.
// An absent value must not become a matching hash of an empty string on both screens.
export function privateHandoffRecorder(plan, context, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error("A private per-walk key is required");
  const recorder = behaviorRecorder(plan, context);
  const scope = [
    context.site,
    context.release,
    context.plan,
    context.trace,
    context.source,
    context.actor,
  ];
  const alias = (field, value) => {
    if (typeof value !== "string" || !value.trim())
      throw Error("Missing observed identifier");
    return createHmac("sha256", key)
      .update(JSON.stringify([...scope, field, value]))
      .digest("hex");
  };
  return ({
    edge,
    side,
    entity,
    recipient,
    role,
    screen,
    facts = {},
    capture,
  }) => {
    const observed = Object.entries(facts).filter(
      ([, v]) => v != null && v !== "",
    );
    return recorder.handoff({
      edge,
      side,
      role,
      screen,
      capture,
      entity: alias("record", entity),
      recipient: alias("recipient", recipient),
      facts: Object.fromEntries(
        observed.map(([k, v]) => [k, alias("fact." + k, v)]),
      ),
      evidence: `Observed ${side} on ${screen} as ${role}.`,
    });
  };
}

// A walk owns its evidence. A diagnostic shortcut must start a separate walk.
// The adapter supplies the observed names and IDs, never the expected ones.
export function startWalk(plan, context, channels) {
  const edges = structuredClone(plan.transitions);
  channels = { ...channels };
  const supported = new Set(["screen", "api", "inbox"]);
  if (
    !edges.length ||
    new Set(edges.map((t) => t.id)).size !== edges.length ||
    edges.some((t) => !supported.has(channels[t.id])) ||
    channels[edges.at(-1).id] !== "screen"
  )
    throw Error(
      "Specify a receiving channel for every step and finish on screen",
    );
  const record = privateHandoffRecorder(
    { ...plan, transitions: edges },
    context,
    randomBytes(32),
  );
  const events = [];
  let index = 0,
    pending = false,
    stopped = false;
  function observe(edge, side, sample) {
    const t = edges[index];
    if (
      stopped ||
      !t ||
      edge !== t.id ||
      (pending ? !["arrival", "missing"].includes(side) : side !== "departure")
    )
      throw Error("Unexpected handoff order. Start a new walk for a retry");
    const { channel, screen, role, entity, recipient, facts } = sample;
    if (!supported.has(channel) || (pending && channel !== channels[edge]))
      throw Error("Wrong evidence channel");
    if (side === "missing" && (role !== t.toRole || screen !== t.to))
      throw Error("Inspect the intended destination before declaring absence");
    const event = record({
      edge,
      side,
      screen,
      role,
      entity,
      recipient,
      facts,
    });
    if (side === "missing") {
      if (
        !t.withinSeconds ||
        Date.parse(event.at) - Date.parse(events.at(-1).at) <
          t.withinSeconds * 1000
      )
        throw Error("Missing requires an observed deadline");
      stopped = true;
    }
    event.evidence = channel + " · " + event.evidence;
    events.push(event);
    if (pending) index++;
    pending = !pending;
  }
  return { observe, events: () => structuredClone(events) };
}

// A unique visible value in the recipient's own record. Use a scoped Playwright
// locator. Ambiguous, detached or unloaded surfaces are not proof of failure.
export async function visibleReceipt(locator, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw Error("A positive timeout is required");
  try {
    await locator.waitFor({ state: "visible", timeout: timeoutMs });
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    return null;
  }
  const value = (await locator.innerText({ timeout: timeoutMs })).trim();
  if (!value || !(await locator.isVisible())) throw Error("Unstable receipt");
  return value;
}

// Turn a reviewed job-list path into a behavior plan. The catalog supplies intent,
// not observations. Adapters define comparable fields and a real delivery budget.
export function planChain(chain, metadata, contracts, devices = {}) {
  if (chain.device !== metadata.device) throw Error("Unexpected final device");
  const legs = chain.deviceOptions.map(({ id, devices: allowed }) => {
    const device = devices[id] ?? chain.device;
    if (!allowed.includes(device))
      throw Error("Specify an available device for " + id);
    return device;
  });
  if (legs.at(-1) !== chain.device) throw Error("Unexpected final device");
  const channels = {};
  const transitions = chain.checkpoints.map(
    ({ id, from, to, fromRole, toRole }) => {
      const spec = contracts[id];
      if (
        !spec?.carry?.length ||
        !Number.isInteger(spec.withinSeconds) ||
        spec.withinSeconds < 1
      )
        throw Error("Define what must survive and when for " + id);
      channels[id] = spec.channel;
      return {
        id,
        from,
        to,
        fromRole,
        toRole,
        carry: [...spec.carry],
        withinSeconds: spec.withinSeconds,
      };
    },
  );
  const plan = {
    ...metadata,
    kind: "plan",
    journey: chain.job,
    role: transitions[0].fromRole,
    transitions,
  };
  if (new Set(legs).size > 1) {
    plan.device = "mixed";
    plan.variant += " · " + legs.join(" → ");
  }
  return { plan, channels };
}
