/**
 * Lane 9 (fewer gates): one approval per scenario. Pure, so it is tested without the server.
 *
 *  - The scopes a scenario needs are asked together: the "manage journeys" set plus whatever else the scenario names
 *    (tickets, studies, recording) in the same sign_in call.
 *  - The owner grants what they tick. A partial grant is kept and used; what is still missing is said in one sentence.
 *  - A scope found missing later is asked for once, in one sentence that names the exact call, while everything that
 *    does not need it carries on.
 */
import { plainScopes } from "./plain-scopes.js";

/** The six permissions one "manage journeys" approval covers. */
export const MANAGE_JOURNEYS_SCOPES = ["read:job_check", "run:tests", "write:job_import", "write:jobs", "write:accounts", "write:setup"] as const;
/** The scopes sign_in can ask for by name. */
export const SIGN_IN_SCOPES = ["write:findings", "run:tests", "write:setup", "write:accounts", "write:tickets", "write:fix_shipped", "write:confirm", "write:jobs", "read:job_check", "write:job_import", "write:recording", "write:studies"] as const;
const MAX_SCOPES_PER_REQUEST = 10;

/** What one sign_in call asks for: the preset and the named scopes together, never one instead of the other. */
export function signInScopes(args: { manage_journeys?: unknown; scopes?: unknown }): string[] {
  const named = Array.isArray(args.scopes) ? args.scopes.filter((s): s is string => typeof s === "string") : [];
  const all = [...(args.manage_journeys === true ? MANAGE_JOURNEYS_SCOPES : []), ...named];
  return [...new Set(all)].slice(0, MAX_SCOPES_PER_REQUEST);
}

/** What came back from an approval, against what was asked. A partial grant is a grant. */
export function grantOutcome(requested: readonly string[], granted: readonly string[]): { usable: boolean; missing: string[]; sentence: string } {
  const missing = requested.filter((s) => !granted.includes(s));
  const got = requested.filter((s) => granted.includes(s));
  if (!missing.length) return { usable: true, missing, sentence: "" };
  if (!got.length) return { usable: false, missing, sentence: `The owner approved none of what was asked (${plainScopes(missing)}). The previous connection is kept.` };
  return { usable: true, missing, sentence: `Approved: ${plainScopes(got)}. Not approved: ${plainScopes(missing)}. Carry on with everything that does not need it, and ask for it once more only if a later step needs it.` };
}

/** One sentence for a permission found missing in the middle of the work. */
export function missingScopeSentence(scope: string, detail: string): string {
  const askable = (SIGN_IN_SCOPES as readonly string[]).includes(scope);
  const what = plainScopes([scope]);
  return askable
    ? `This step needs permission to ${what} (403: ${detail}). Ask the owner once: call sign_in with {"change_access":true,"scopes":["${scope}"]} and show the link. Keep the connection, and carry on with everything that does not need it.`
    : `This step needs permission to ${what} (403: ${detail}). The owner adds it in Settings → Coding agents on the existing connection. Carry on with everything that does not need it.`;
}
