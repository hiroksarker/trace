/**
 * Release readiness score: one number from 0 to 100 that says how safe a
 * release is to ship, with the inputs kept so people can see why.
 *
 *   score = 40% coverage + 40% pass rate + 20% defect health
 *
 * - coverage: share of the release's acceptance criteria with at least one test case
 * - pass rate: share of those covering test cases whose latest result is "passed"
 * - defect health: 1 minus 0.25 per open major bug and 0.05 per open minor bug, floored at 0
 *
 * Any open critical bug, or a score under the threshold, makes the verdict "no-go".
 */
export interface ReadinessInput {
  criteriaTotal: number;
  criteriaCovered: number;
  casesTotal: number;
  casesPassed: number;
  casesFailed: number;
  openBugs: { critical: number; major: number; minor: number };
}

export interface Readiness {
  score: number;
  verdict: 'go' | 'no-go';
  coverage: number;
  passRate: number;
  defectHealth: number;
  reasons: string[];
}

export const DEFAULT_THRESHOLD = 80;

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

export function computeReadiness(input: ReadinessInput, threshold = DEFAULT_THRESHOLD): Readiness {
  const coverage = ratio(input.criteriaCovered, input.criteriaTotal);
  const passRate = ratio(input.casesPassed, input.casesTotal);
  const { critical, major, minor } = input.openBugs;
  const defectHealth = Math.max(0, 1 - major * 0.25 - minor * 0.05);
  const score = Math.round(100 * (0.4 * coverage + 0.4 * passRate + 0.2 * defectHealth));

  const reasons: string[] = [];
  if (input.criteriaTotal === 0) reasons.push('no acceptance criteria on stories in this release');
  else if (coverage < 1) {
    reasons.push(`${input.criteriaTotal - input.criteriaCovered} of ${input.criteriaTotal} acceptance criteria have no test`);
  }
  if (input.casesFailed > 0) reasons.push(`${input.casesFailed} test case(s) failing`);
  const notRun = input.casesTotal - input.casesPassed - input.casesFailed;
  if (notRun > 0) reasons.push(`${notRun} test case(s) not passed yet`);
  if (critical > 0) reasons.push(`${critical} open critical bug(s)`);
  if (major + minor > 0) reasons.push(`${major} major and ${minor} minor open bug(s)`);
  if (score < threshold) reasons.push(`score ${score} is below ${threshold}`);

  return {
    score,
    verdict: critical === 0 && score >= threshold ? 'go' : 'no-go',
    coverage: Number(coverage.toFixed(3)),
    passRate: Number(passRate.toFixed(3)),
    defectHealth: Number(defectHealth.toFixed(3)),
    reasons,
  };
}
