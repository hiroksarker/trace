import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { signupMode } from './signup-mode.js';

const before = process.env.ALLOW_SIGNUP;
afterEach(() => {
  if (before === undefined) delete process.env.ALLOW_SIGNUP;
  else process.env.ALLOW_SIGNUP = before;
});

test('only "true" or nothing opens sign-up, so a slip closes it', () => {
  const mode = (value: string) => ((process.env.ALLOW_SIGNUP = value), signupMode());
  assert.deepEqual(['true', '', 'approval', ' Approval ', 'false', 'aproval', 'no', '0'].map(mode), [
    'open', 'open', 'approval', 'approval', 'closed', 'closed', 'closed', 'closed',
  ]);
  delete process.env.ALLOW_SIGNUP;
  assert.equal(signupMode(), 'open');
});
