export const STORY_SCHEMA: 'journey-story/1';
export function observed(input: { handover: { id: string; reference: string }; side: 'left' | 'arrived'; text?: string; frame?: string | null; at?: string; screen?: string; root?: string; by?: 'mailbox' | 'screen'; record?: string; fields?: Record<string, string | null> }): Record<string, unknown>;
export function storyOf(plan: Record<string, unknown>, events?: ReadonlyArray<Record<string, unknown>>): { schema: string; state: string; line: Array<Record<string, unknown>>; brokeAt: { index: number; kind: string; id: string; role: string; lostInHandover: boolean; failed: string | null; reason: string | null } | null; answers: { arrived: string; finished: string; understood: string } } & Record<string, unknown>;
export function compareStories(stories: ReadonlyArray<Record<string, unknown>>): Array<Record<string, unknown>>;
export function handoversOf(story: Record<string, unknown>): Array<Record<string, unknown>>;
export function storiesOfRun(run: string): Array<Record<string, unknown>>;
export function framesOfStories(stories: unknown): string[];
export function masked(value: unknown, reference?: string): string;
