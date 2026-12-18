// Vendored UNCHANGED from Dugai1975/InsightFlow@cd48f4bcc:engine/src/jobcheck/contract.ts (the result part).
// The job-check-result/2 contract the RevealWhy server reads (additive over /1, which it still reads). Do not edit here:
// change it there and copy it again.
// Also from that file, unchanged, the two names the result part uses:
export const RESULT_SCHEMA = 'job-check-result/2' as const;
export const ROUTES = ['screen', 'assistant', 'help'] as const;
export type Route = (typeof ROUTES)[number];

// ───────────────────────────── the result ─────────────────────────────

export const VERDICTS = ['done', 'done_with_struggle', 'not_done', 'could_not_tell'] as const;
export type Verdict = (typeof VERDICTS)[number];

/**
 * /2 (the coordinator's final ruling of 12 Dec): covered_action, a key action hidden behind a cookie banner, a chat window
 * or another box (coveredBy says which). A reader that does not know a kind shows it as a generic finding.
 */
export const FINDING_KINDS = ['hidden_way', 'misread_word', 'dead_end', 'permission_dead_end', 'no_effect', 'route_disagrees', 'assistant_off_task', 'contradicting_status', 'covered_action'] as const;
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
  /** The visitor's own words: why it did this, and what it expected ('' when it gave none; never our refusal, which is in refused). */
  why: string;
  expected: string;
  changed: boolean;
  refused: string | null;
  /** A frame worth showing on the results page (at most 8 per run, the stuck step among them). */
  key?: true;
  /** The strip's caption for a key frame (≤ 120). */
  caption?: string;
}

export interface Misread {
  step: number;
  control: string | null;
  expected: string;
  then: 'went back' | 'nothing changed';
}

export interface Cite {
  /** The action-log line (actions.jsonl) the verdict cites. */
  step: number;
  /** Its frame, relative to the result's folder, or null. */
  shot: string | null;
  page: string;
}
export interface RouteRun {
  route: Route;
  /** The attempt: the nth walk of this route for this job (1, 2, …); each attempt is its own RouteRun. */
  run: number;
  verdict: Verdict;
  /** Plain words: why this verdict (this attempt's own observation). */
  why: string;
  /** /2: the verdict's cited lines, each with its frame (the episode link). */
  cite?: Cite[];
  /** Our safety stopped the walk at the send step (verdict could_not_tell, ours): where, and the control. */
  reachedSend?: { step: number; control: string | null };
  /** The device the run walked on (absent: computer); the compare never sets a phone run against a computer run. */
  device?: 'computer' | 'phone' | 'tablet';
  /** The viewport the walk ran at, when its log has it. */
  viewport?: { width: number; height: number };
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
  /** The spot on that screenshot, in its own pixels: the pressed element, when the press left the screen as it was. */
  box?: { x: number; y: number; w: number; h: number };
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
  /**
   * /2, covered_action: what lay over the key action (consent: a cookie banner; chat: a chat window; other: another box
   * that stays on screen), with that box's own first words, masked; and the hidden control's words, when known.
   */
  coveredBy?: { kind: 'consent' | 'chat' | 'other'; control?: string; words: string };
}

export interface JobResult {
  id: string;
  side: string;
  goal: string;
  verdict: Verdict;
  why: string;
  /** One plain line for the results page. */
  summary?: string;
  /** One true/false per done_when item of the job list, in its order. */
  doneWhenMet?: boolean[];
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
