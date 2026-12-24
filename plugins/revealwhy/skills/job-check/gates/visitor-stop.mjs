/**
 * Lane 9 (fewer gates). The visitor goes like a user and fails like a user (owner's rule, 21 December). A visitor that
 * stopped because it could not find the way, did not wait for the product, or lost patience has given the result the
 * owner pays for: "not done", with that reason. Nothing of ours relabels it as "could not tell".
 *
 * Only an interruption of ours stays "could not tell": our guard stopped a request, or the route was never walked.
 */
export const GAVE_UP = ['could_not_find', 'did_not_wait', 'lost_patience'];
export const GAVE_UP_SAYS = {
  could_not_find: 'could not find the way',
  did_not_wait: 'did not wait for the product to answer',
  lost_patience: 'lost patience',
};
const ours = (lines) => lines.some((l) => l.result === 'stopped by our guard');
/**
 * One route of a summary, with the action log of its walk, as the result it is.
 *  - "skipped (budget)" stays as it came: the action limit is ours. Lost patience is measured by the driver (lane 6,
 *    visitor/patience.mjs) and arrives as gaveUp on a walk the visitor ended.
 *  - "could_not_tell" or "not done" with the visitor's own reason (gaveUp) and no stop of ours: not done, with it.
 * Anything else is returned as it came.
 */
export function asVisitorResult(route, lines = []) {
  const r = route ?? {};
  const last = lines.at(-1)?.line;
  const cite = (r.cite ?? []).length ? r.cite : last !== undefined ? [last] : [];
  if (r.verdict === 'skipped (budget)') return r;
  if (!GAVE_UP.includes(r.gaveUp)) return r;
  if (!['not done', 'could_not_tell', 'could not tell'].includes(r.verdict)) return r;
  if (ours(lines)) return { ...r, gaveUp: undefined };
  const said = `The visitor ${GAVE_UP_SAYS[r.gaveUp]}.`;
  return { ...r, verdict: 'not done', cite, why: String(r.why ?? '').includes(said) ? r.why : `${said}${r.why ? ` ${r.why}` : ''}` };
}
