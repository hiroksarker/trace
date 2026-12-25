import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeReadiness } from './readiness.js';

const none = { critical: 0, major: 0, minor: 0 };

test('fully covered, all passing, no bugs is a go at 100', () => {
  const r = computeReadiness({
    criteriaTotal: 4, criteriaCovered: 4, casesTotal: 6, casesPassed: 6, casesFailed: 0, openBugs: none,
  });
  assert.equal(r.score, 100);
  assert.equal(r.verdict, 'go');
  assert.deepEqual(r.reasons, []);
});

test('an open critical bug blocks the release whatever the score', () => {
  const r = computeReadiness({
    criteriaTotal: 4, criteriaCovered: 4, casesTotal: 6, casesPassed: 6, casesFailed: 0,
    openBugs: { critical: 1, major: 0, minor: 0 },
  });
  assert.equal(r.score, 100);
  assert.equal(r.verdict, 'no-go');
  assert.ok(r.reasons.includes('1 open critical bug(s)'));
});

test('half coverage and half passing scores 60 and explains why', () => {
  const r = computeReadiness({
    criteriaTotal: 4, criteriaCovered: 2, casesTotal: 4, casesPassed: 2, casesFailed: 1, openBugs: none,
  });
  assert.equal(r.score, 60);
  assert.equal(r.verdict, 'no-go');
  assert.deepEqual(r.reasons, [
    '2 of 4 acceptance criteria have no test',
    '1 test case(s) failing',
    '1 test case(s) not passed yet',
    'score 60 is below 80',
  ]);
});

test('major and minor bugs lower defect health, floored at zero', () => {
  const r = computeReadiness({
    criteriaTotal: 1, criteriaCovered: 1, casesTotal: 1, casesPassed: 1, casesFailed: 0,
    openBugs: { critical: 0, major: 5, minor: 0 },
  });
  assert.equal(r.defectHealth, 0);
  assert.equal(r.score, 80);
  assert.equal(r.verdict, 'go');
});

test('a release with nothing in it is not ready', () => {
  const r = computeReadiness({
    criteriaTotal: 0, criteriaCovered: 0, casesTotal: 0, casesPassed: 0, casesFailed: 0, openBugs: none,
  });
  assert.equal(r.score, 20);
  assert.equal(r.verdict, 'no-go');
  assert.equal(r.reasons[0], 'no acceptance criteria on stories in this release');
});
