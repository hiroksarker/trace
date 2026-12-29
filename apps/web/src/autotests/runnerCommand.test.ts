import { expect, test } from 'vitest';
import { runnerCommand } from './runnerCommand';

const key = { token: 'trc_made_up', workspace: 'w-1' };

test('the command starts a runner where it is pasted', () => {
  expect(runnerCommand('computer', key, 'http://localhost:8080')).toBe(
    "(cd apps/runner && npm ci && npm run build) && \\\nTRACE_URL='http://localhost:8080' TRACE_TOKEN='trc_made_up' TRACE_WORKSPACE='w-1' node apps/runner/dist/main.js",
  );
  expect(runnerCommand('computer', key, 'http://localhost:8080', true)).toMatch(/main\.js --headed$/);
  expect(runnerCommand('computer', key, 'http://localhost:8080', false, "~/Ann's code")).toMatch(/main\.js --projects '~\/Ann'\\''s code'$/);
  expect(runnerCommand('docker', key, '')).toBe(
    "printf '\\nRUNNER_TOKEN=%s\\nRUNNER_WORKSPACE=%s\\n' 'trc_made_up' 'w-1' >> .env && \\\ndocker compose --profile runner up -d --build runner",
  );
});
