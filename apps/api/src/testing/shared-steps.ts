export interface CaseStep {
  action: string;
  expected?: string;
  data?: string;
  /** The shared set this step came from, and its place in it. A set used in a case starts at part 0. */
  shared?: string;
  part?: number;
}
export type PlainStep = Pick<CaseStep, 'action' | 'expected' | 'data'>;

const plain = ({ action, expected, data }: CaseStep): PlainStep => ({
  action: action.trim(), expected: expected?.trim() ?? '', ...(data?.trim() ? { data: data.trim() } : {}),
});
const marked = (id: string, steps: PlainStep[]): CaseStep[] => steps.map((s, part) => ({ ...plain(s), shared: id, part }));

/** The shared sets a case's steps use, each once. */
export const setsIn = (steps: CaseStep[]): string[] => [...new Set(steps.flatMap((s) => (s.shared ? [s.shared] : [])))];

/**
 * A case's steps with every use of a shared set written out as the set reads now. A use is its first step;
 * the rest of its old copy is dropped, so a set that grew or shrank still lands in the right place.
 * Sets not in `sets` are left alone.
 */
export function expandShared(steps: CaseStep[], sets: Map<string, PlainStep[]>): CaseStep[] {
  return steps.flatMap((s) => {
    const set = s.shared ? sets.get(s.shared) : undefined;
    if (!set) return [s];
    return s.part ? [] : marked(s.shared!, set);
  });
}

/** The case keeps the steps as its own, no longer tied to the set. */
export const detach = (steps: CaseStep[], id: string): CaseStep[] => steps.map((s) => (s.shared === id ? plain(s) : s));

/** What stops a shared set from being saved, or null. */
export function setProblem(title: string, steps: PlainStep[]): string | null {
  if (!title.trim()) return 'give the shared steps a name';
  if (!steps.length) return 'add at least one step';
  const empty = steps.findIndex((s) => !s.action.trim());
  return empty >= 0 ? `step ${empty + 1} has no action` : null;
}
