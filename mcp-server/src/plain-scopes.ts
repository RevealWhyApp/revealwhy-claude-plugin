/**
 * What a signed-in key may do, in the person's words (sign_in_status's sentence). F18: never a raw scope name: a scope
 * with no plain words here is said as "other things the owner ticked". Pure, so it is tested without the server.
 */
export const PLAIN_SCOPES: Record<string, string> = {
  "read:analytics": "read results",
  "read:findings": "read problems",
  "write:findings": "report fixes",
  "run:staging": "act on the verified staging site using test inboxes",
  "run:tests": "run tests",
  "write:setup": "set the product up",
  "write:accounts": "make RevealWhy test accounts and add their test logins",
  "write:tickets": "send problems to GitHub or Notion",
  "write:fix_shipped": "mark fixes shipped",
  "run:synthetic": "run AI shoppers",
  "write:confirm": "confirm goals' steps for paid runs",
  "write:studies": "create participant studies and links",
  "write:recording": "turn recording of real visitors on or off",
  "write:profiles": "write test visitors' profiles",
  "write:issues": "change problems' status",
  // JOB-IMPORT: the job-check plugin's three boxes
  "write:job_import": "save check results and screenshots",
  "read:job_check": "read job checks",
  "read:attention": "use attention on screens",
  // JOURNEYS (0245)
  "write:jobs": "add and edit saved journeys",
  "write:runs": "ask for checks of jobs",
};

/** "read results, read problems and run tests" */
export function plainScopes(scopes: readonly string[]): string {
  const known = scopes.filter((s) => PLAIN_SCOPES[s] !== undefined).map((s) => PLAIN_SCOPES[s]!);
  const w = known.length < scopes.length ? [...known, "other things the owner ticked"] : known;
  return w.length <= 1 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}
