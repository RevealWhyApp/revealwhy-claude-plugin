// Vendored UNCHANGED from Dugai1975/InsightFlow@39794668:engine/src/jobcheck/contract.ts (the result part).
// The job-check-result/1 contract the RevealWhy server reads. Do not edit here: change it there and copy it again.
// Also from that file, unchanged, the two names the result part uses:
export const RESULT_SCHEMA = 'job-check-result/1' as const;
export const ROUTES = ['screen', 'assistant', 'help'] as const;
export type Route = (typeof ROUTES)[number];

// ───────────────────────────── the result ─────────────────────────────

export const VERDICTS = ['done', 'done_with_struggle', 'not_done', 'could_not_tell'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const FINDING_KINDS = ['hidden_way', 'misread_word', 'dead_end', 'permission_dead_end', 'no_effect', 'route_disagrees', 'assistant_off_task', 'contradicting_status'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export interface StepOut {
  n: number;
  verb: string;
  /** The control as a person would name it, or null. */
  control: string | null;
  /** The page after the step: its address (ids cut, values scrubbed) and its short name. */
  page: string;
  pageName: string | null;
  /** The masked picture after the step, relative to the result's folder, or null. */
  shot: string | null;
  /** The visitor's own words: why it did this, and what it expected. */
  why: string;
  expected: string;
  changed: boolean;
  refused: string | null;
}

export interface Misread {
  step: number;
  control: string | null;
  expected: string;
  then: 'went back' | 'nothing changed';
}

export interface RouteRun {
  route: Route;
  run: number;
  verdict: Verdict;
  /** Plain words: why this verdict. */
  why: string;
  /** What made a done a struggle (empty otherwise). */
  struggle: string[];
  steps: StepOut[];
  lostAt: { page: string; control: string | null; step: number } | null;
  wordsNotUnderstood: string[];
  misreads: Misread[];
  /** The visitor's own last words (on its done or stuck), or null. */
  visitorSaid: string | null;
  stop: string | null;
  costUsd: number;
  /** The first screen's masked picture, and the one where the visitor stopped, when kept (relative paths). */
  firstShot: string | null;
  stopShot: string | null;
  /** Counted actions, as the server stores them (the struggle by length). */
  actions: number;
}

export interface Evidence {
  route: Route;
  run: number;
  step: number;
  shot: string | null;
}

export interface Finding {
  id: string;
  jobId: string;
  route: Route;
  kind: FindingKind;
  /** Where: a page address, or "start" when the start could not be entered. */
  place: string;
  words: string;
  evidence: Evidence[];
  certainty: 'seen once' | 'confirmed';
  /** In how many of the route's runs it was seen. */
  runsSeen: number;
}

export interface JobResult {
  id: string;
  side: string;
  goal: string;
  verdict: Verdict;
  why: string;
  runs: RouteRun[];
  routesNotRun: { route: Route; why: string }[];
  costUsd: number;
}

export interface JobCheckResult {
  schema: typeof RESULT_SCHEMA;
  product: string;
  site: string;
  startedAt: string;
  finishedAt: string;
  model: string;
  vision: boolean;
  runsPerRoute: number;
  caps: { perJobUsd: number; perRunUsd: number };
  costUsd: number;
  notes: string[];
  jobs: JobResult[];
  findings: Finding[];
}
