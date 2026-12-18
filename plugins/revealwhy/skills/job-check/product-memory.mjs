import { comparisonTools } from './signals.mjs';
// Only proposed observations are shared. There is deliberately no "fixed" action.
const observations = {
  existing_only: 'The record already existed when the check started.',
  matched_record: 'The same record was identified on both sides.',
  submitted: 'The sender submitted a reply.',
  alert_received: 'The recipient received the alert.',
  control_only: 'The result appeared through a diagnostic shortcut.',
  source_named: 'The overview identified the publisher.',
  progress_dialog: 'Share opened access to progress.',
  separate_sessions: 'The roles reached separate workspaces.',
  entry_only: 'Only the entry screens were observed.',
};
const reasons = {
  missing_receipt: 'The expected receipt was missing.',
  wrong_record: 'The destination showed a different record.',
  changed_value: 'A value changed during the handoff.',
  missing_fixture: 'An isolated test record is needed.',
  ambiguous_action: 'The action may lead to a different task.',
  not_visible: 'The result was not visible at the destination.',
  unconfirmed: 'The outcome is still unconfirmed.',
  needs_review: 'Review the evidence before testing again.',
};
const actions = {
  open_original: 'Open the original destination and match the visible result to the same record.',
  compare_selection: 'Match the selected option and follow-up state on both sides.',
  verify_answer: 'Match the reply and the original question as the intended recipient.',
  verify_source: 'Check the answer against the published fact and its source.',
  check_receipt: 'Match the receipt to this attempt and the original record.',
  check_access: 'Check the intended reader and an ungranted control on the same revision.',
  inspect_destination: 'Compare the purpose of the action with the destination before sending anything.',
};
const id = /^[a-zA-Z0-9_-]{1,16}$/;
const hash = /^[a-f0-9]{64}$/;
export function checkedDraft(draft, productId) {
  // Reconstruct from allowed fields before any network call. Never forward a walk file.
  const text = (x, re) => typeof x === 'string' && re.test(x);
  if (
    !draft ||
    draft.productId !== productId ||
    typeof draft.site !== 'string' ||
    new URL(draft.site).origin !== draft.site ||
    !Number.isSafeInteger(draft.base_version) ||
    draft.base_version < 1 ||
    !Array.isArray(draft.entries) ||
    !draft.entries.length ||
    draft.entries.length > 50
  )
    throw Error('Invalid draft');
  const entries = draft.entries.map((e) => {
    const { journey, step, devices, source, environment, route, reason, next, observed, anchors, rules } = e;
    if (
      !text(journey, id) ||
      !text(step, id) ||
      !Array.isArray(devices) ||
      !devices.length ||
      devices.length > 64 ||
      !devices.every((d) => ['computer', 'phone', 'tablet'].includes(d)) ||
      !['agent', 'simulation'].includes(source) ||
      !['isolated', 'site'].includes(environment) ||
      !['original', 'control'].includes(route) ||
      typeof reason !== 'string' ||
      !Object.hasOwn(reasons, reason) ||
      typeof next !== 'string' ||
      !Object.hasOwn(actions, next) ||
      (observed !== undefined &&
        (!Array.isArray(observed) ||
          observed.length > 9 ||
          !observed.every((x) => typeof x === 'string' && Object.hasOwn(observations, x)))) ||
      (anchors !== undefined &&
        (!Array.isArray(anchors) || anchors.length > 128 || !anchors.every((x) => text(x, hash)))) ||
      (rules !== undefined &&
        (!Array.isArray(rules) ||
          rules.length > 32 ||
          !rules.every(
            (r) => text(r.a, hash) && text(r.b, hash) && ['identity', 'version', 'content'].includes(r.kind),
          )))
    )
      throw Error('Invalid entry');
    return {
      journey,
      step,
      devices,
      source,
      environment,
      route,
      reason,
      next,
      observed,
      anchors,
      rules: rules?.map(({ a, b, kind }) => ({ a, b, kind })),
    };
  });
  return { productId, site: draft.site, base_version: draft.base_version, entries };
}
export function brief(data) {
  return {
    ...data,
    entries: data.entries.map((e) => ({
      ...e,
      seen: (e.observed ?? []).map((o) => observations[o]),
      previous: reasons[e.reason],
      nextCheck: actions[e.next],
    })),
  };
}

// The execution class is shared across machines. Receipt aliases remain
// specific to a new walk. Never return a partial match or a control as a fix.
export function resumeRoute(snapshot, expected) {
  const { productId, site, version, journey, step, devices, source, environment, route } = expected;
  if (snapshot.productId !== productId || snapshot.site !== site || snapshot.version !== version)
    throw Error('Read the current memory for this site and plan');
  const matches = snapshot.entries.filter(
    (e) =>
      e.journey === journey &&
      e.step === step &&
      e.source === source &&
      e.environment === environment &&
      e.route === route &&
      JSON.stringify(e.devices) === JSON.stringify(devices),
  );
  if (matches.length !== 1) throw Error('No unique route in this context');
  const entry = structuredClone(matches[0]);
  checkedDraft({ productId, site, base_version: version, entries: [entry] }, productId);
  const known = new Set(entry.anchors ?? []);
  return {
    entry,
    recognizes: (hint) => known.has(hint.key),
    ...comparisonTools(() => (entry.rules ? entry : undefined)),
  };
}
