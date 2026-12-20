import { z } from "zod/v3";

// Only ordinal references, never tool payloads, user identifiers or access links.
const ref = z.number().int().min(1).max(9999);
const event = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("approval"),
      permission: ref,
      linkShown: z.boolean(),
    })
    .strict(),
  z.object({ kind: z.literal("granted"), permission: ref }).strict(),
  z.object({ kind: z.literal("denied"), permission: ref }).strict(),
  z.object({ kind: z.literal("saved"), record: ref }).strict(),
  z
    .object({ kind: z.literal("read_back"), record: ref, matches: z.boolean() })
    .strict(),
  z.object({ kind: z.literal("sent"), record: ref }).strict(),
  z.object({ kind: z.literal("received"), record: ref }).strict(),
  z
    .object({
      kind: z.literal("step"),
      action: z.enum([
        "installed",
        "tools_loaded",
        "tool_missing",
        "connected",
        "started",
        "finished",
        "context_lost",
        "reported_done",
      ]),
    })
    .strict(),
]);
const observed = {
  goal: z.enum(["install", "connect", "run", "save", "deliver"]),
  events: z
    .array(event)
    .min(1)
    .max(200)
    .describe(
      "One task in time order. Reuse an ordinal only for the same permission or record in the same workspace. Mark matches only after checking saved content. Use received only for independent recipient confirmation.",
    ),
};
type Event = z.infer<typeof event>;
type Goal = z.infer<typeof observed.goal>;
export function auditJourney(goal: Goal, events: Event[]) {
  const issues: { step: number; problem: string; next: string }[] = [];
  const asked = new Set<number>(),
    grants = new Set<number>();
  let installed = false,
    loaded = false,
    connected = false,
    running = false,
    finished = false;
  let saved: number | undefined,
    sent: number | undefined,
    verified = false,
    received = false,
    prompts = 0;
  const confirmed = () =>
    ({
      install: installed && loaded,
      connect: connected,
      run: finished,
      save: verified,
      deliver: received,
    })[goal];
  events.forEach((e, i) => {
    const flag = (problem: string, next: string) =>
      issues.push({ step: i + 1, problem, next });
    switch (e.kind) {
      case "approval":
        prompts++;
        if (!e.linkShown)
          flag(
            "The person had no way to approve access.",
            "Show the approval link or open the client authorization window.",
          );
        if (grants.has(e.permission))
          flag(
            "The agent asked again for access already granted.",
            "Check the existing connection before requesting more access.",
          );
        else if (asked.has(e.permission))
          flag(
            "The same approval was requested twice.",
            "Resume the pending request and check its status.",
          );
        asked.add(e.permission);
        break;
      case "granted":
        grants.add(e.permission);
        asked.delete(e.permission);
        break;
      case "denied":
        if (grants.has(e.permission))
          flag(
            "An approved action was refused.",
            "Compare the active account, product and effective permissions.",
          );
        grants.delete(e.permission);
        asked.delete(e.permission);
        break;
      case "saved":
        saved = e.record;
        verified = false;
        break;
      case "read_back":
        if (saved === undefined || saved !== e.record || !e.matches) {
          flag(
            "The result did not match the saved record.",
            "Reopen the exact record and compare its content before claiming success.",
          );
          verified = false;
        } else verified = true;
        break;
      case "sent":
        sent = e.record;
        received = false;
        break;
      case "received":
        received = sent === e.record;
        if (!received)
          flag(
            "The receipt has no matching send.",
            "Match the same request in the recipient account.",
          );
        break;
      case "step":
        switch (e.action) {
          case "installed":
            installed = true;
            loaded = false;
            break;
          case "tools_loaded":
            loaded = installed;
            break;
          case "tool_missing":
            loaded = false;
            flag(
              "A required tool was unavailable.",
              "Compare the loaded tools with the installed version and reload the plugin.",
            );
            break;
          case "connected":
            connected = true;
            break;
          case "started":
            running = true;
            finished = false;
            break;
          case "finished":
            finished = running;
            running = false;
            break;
          case "context_lost":
            running = false;
            connected = false;
            flag(
              "The agent lost the task during a transition.",
              "Restore the task and product before continuing.",
            );
            break;
          case "reported_done":
            if (!confirmed())
              flag(
                "Success was reported before the outcome was verified.",
                "Check the requested outcome before reporting completion.",
              );
        }
    }
  });
  const next = {
    install: "Confirm the installed tools load in the client.",
    connect: "Check the active product and permissions.",
    run: "Confirm a started run reached its end.",
    save: "Read back the same record and check its content.",
    deliver: "Confirm receipt of the same request in the recipient account.",
  };
  return {
    basis: "Supplied agent observations only",
    goal,
    steps: events.length,
    approvalPrompts: prompts,
    outcome: confirmed()
      ? issues.length
        ? "completed_with_friction"
        : "completed"
      : "unverified",
    issues,
    next: confirmed()
      ? (issues[0]?.next ?? "Repeat in a fresh session to check consistency.")
      : next[goal],
  };
}

const needs = {
  inspect: ["find_journeys", "journey_readiness", "review_journey"],
  check: [
    "find_journeys",
    "journey_readiness",
    "walk_journey",
    "review_journey",
  ],
  create_and_check: [
    "import_jobs",
    "find_journeys",
    "journey_readiness",
    "walk_journey",
    "review_journey",
  ],
};
export const preflight = z
  .object({
    task: z.enum(["inspect", "check", "create_and_check"]),
    site: z
      .string()
      .url()
      .refine((value) => {
        const u = URL.canParse(value) ? new URL(value) : null;
        return (
          u?.protocol === "https:" &&
          !u.username &&
          !u.password &&
          u.pathname === "/" &&
          !u.search &&
          !u.hash
        );
      }),
    product: z.string().min(1).max(100).optional(),
    clientTools: z
      .array(z.string().regex(/^[a-z_]{1,64}$/))
      .max(250)
      .optional(),
  })
  .strict();
type Grant = {
  state: "unlinked" | "unknown" | "expired" | "saved";
  site?: string;
  product?: string;
  scopes?: string[];
};
export function checkSetup(
  input: z.infer<typeof preflight>,
  tools: { name: string; scope: string }[],
  grant: Grant,
) {
  const required = needs[input.task];
  const absent = required.filter((name) => !tools.some((t) => t.name === name));
  const hidden = input.clientTools
    ? required.filter(
        (name) => !input.clientTools!.includes(name) && !absent.includes(name),
      )
    : null;
  const scopes = new Set(
    tools.filter((t) => required.includes(t.name)).map((t) => t.scope),
  );
  if (input.task !== "inspect") scopes.add("write:job_import");
  const actions: Record<string, string> = {
    "read:job_check": "read journeys",
    "run:tests": "run tests",
    "write:job_import": "save results",
    "write:jobs": "edit journeys",
  };
  const siteMatches =
    grant.site &&
    URL.canParse(grant.site) &&
    new URL(grant.site).origin === new URL(input.site).origin;
  const state =
    grant.state !== "saved"
      ? grant.state
      : !grant.site
        ? "unknown"
        : !siteMatches
          ? "different_site"
          : !input.product
            ? "confirm_product"
            : !grant.product
              ? "unknown"
              : grant.product !== input.product
                ? "different_product"
                : !Array.isArray(grant.scopes)
                  ? "unknown"
                  : "matched";
  const missing =
    state === "matched"
      ? [...scopes].filter((s) => !grant.scopes!.includes(s))
      : null;
  const next = absent.length
    ? "Update the plugin. The server lacks a required tool."
    : hidden?.length
      ? "Reload the client plugin. The server already offers the missing tools."
      : state === "unlinked" || state === "expired"
        ? "Check sign_in_status for a pending approval before signing in."
        : state === "different_product" || state === "different_site"
          ? "Stop and confirm the intended product before switching."
          : state === "confirm_product"
            ? "Match the product ID as well as the site. Several products can share a site."
            : state === "unknown"
              ? "Check the existing connection. Unknown permissions do not prove access is missing."
              : missing?.length
                ? "Check the current grant and extend it only for the missing actions."
                : "Reuse this connection and check journey readiness before running.";
  return {
    basis: "Local plugin and saved access only. No live authorization check.",
    connection: state,
    missingOnServer: absent,
    missingInClient: hidden,
    missingActions: missing?.map((s) => actions[s] ?? s) ?? null,
    next,
  };
}

export const auditInput = {
  goal: observed.goal.optional(),
  events: observed.events.optional(),
  preflight: preflight.optional(),
};
