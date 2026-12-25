import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeReadiness } from '../releases/readiness.js';
import { applyBrief, briefMarkdown, buildBriefPrompt, rulesBrief, type ReleaseEvidence } from './brief.js';

function evidence(over: Partial<ReleaseEvidence> = {}, bugs = { critical: 0, major: 0, minor: 0 }): ReleaseEvidence {
  const inputs = { criteriaTotal: 10, criteriaCovered: 10, casesTotal: 10, casesPassed: 10, casesFailed: 0, openBugs: bugs };
  return {
    release: { name: '2.0', targetDate: '2027-01-31', projectKey: 'WEB' },
    readiness: { ...computeReadiness(inputs), inputs },
    openBugs: [],
    uncovered: [],
    failing: [],
    flaky: [],
    latestRun: null,
    ...over,
  };
}

test('a clean release is a go with nothing to fix', () => {
  const b = rulesBrief(evidence());
  assert.equal(b.verdict, 'go');
  assert.equal(b.score, 100);
  assert.match(b.headline, /Release 2\.0 is ready to ship at 100\/100\./);
  assert.deepEqual(b.risks, []);
  assert.deepEqual(b.mustFix, []);
});

test('an open critical bug is a no-go and must be fixed first', () => {
  const b = rulesBrief(
    evidence(
      {
        openBugs: [{ ref: 'WEB-9', title: 'Checkout 500s', severity: 'critical', status: 'in_progress' }],
        failing: [{ caseRef: 'WEB-TC-1', title: 'Pay', message: '500', storyRef: 'WEB-1' }],
        uncovered: [{ storyRef: 'WEB-3', story: 'Discounts', criterion: 'Expired codes say why' }],
        flaky: [{ caseRef: 'WEB-TC-2', title: 'Decline', flips: 4 }],
      },
      { critical: 1, major: 0, minor: 0 },
    ),
  );
  assert.equal(b.verdict, 'no-go');
  assert.match(b.headline, /not ready: 1 critical bug open/);
  assert.deepEqual(b.mustFix, ['WEB-9', 'WEB-TC-1']);
  assert.deepEqual(b.risks.map((r) => r.level), ['high', 'high', 'medium', 'low']);
  assert.match(b.risks[0].evidence, /WEB-9 Checkout 500s \(in progress\)/);
});

test('the model cannot change the verdict or invent ids', () => {
  const base = rulesBrief(evidence({}, { critical: 1, major: 0, minor: 0 }));
  const b = applyBrief(
    base,
    { headline: 'Ship it!', risks: [{ title: 'Risky', level: 'high', evidence: 'x' }], mustFix: ['web-9', 'WEB-404'], recommendation: 'Go.' },
    new Set(['WEB-9']),
  );
  assert.equal(b.verdict, 'no-go');
  assert.equal(b.score, base.score);
  assert.deepEqual(b.mustFix, ['WEB-9']);
  assert.equal(b.aiWritten, true);
});

test('prompt carries the verdict and evidence; markdown is ready to paste', () => {
  const ev = evidence({ openBugs: [{ ref: 'WEB-9', title: 'Checkout 500s', severity: 'critical', status: 'todo' }] }, { critical: 1, major: 0, minor: 0 });
  const prompt = buildBriefPrompt(ev);
  assert.match(prompt, /<verdict>no-go<\/verdict>/);
  assert.match(prompt, /- WEB-9 \[critical, todo\] Checkout 500s/);
  const md = briefMarkdown('2.0', rulesBrief(ev));
  assert.match(md, /^\*\*Release 2\.0: NO-GO \(\d+\/100\)\*\*/);
  assert.match(md, /\*\*Must fix:\*\* WEB-9/);
});

test('with triage, only product failures must be fixed', () => {
  const b = rulesBrief(
    evidence(
      {
        failing: [
          { caseRef: 'WEB-TC-1', title: 'Pay', message: '500', storyRef: 'WEB-1', cause: 'product_bug' },
          { caseRef: 'WEB-TC-6', title: 'Email', message: 'ECONNREFUSED', storyRef: null, cause: 'environment' },
        ],
        latestRun: { ref: 'WEB-RUN-6', name: 'Nightly', passed: 1, failed: 2, triage: '1 product bug, 1 environment' },
      },
      { critical: 0, major: 0, minor: 0 },
    ),
  );
  assert.deepEqual(b.mustFix, b.verdict === 'no-go' ? ['WEB-TC-1'] : []);
  assert.equal(b.risks[0].title, '1 test failing on product bugs');
  assert.match(b.risks[0].evidence, /triage of WEB-RUN-6: 1 product bug, 1 environment/);
  assert.deepEqual(b.risks[1], { title: '1 test failing for other reasons', level: 'low', evidence: 'WEB-TC-6 environment' });
});
