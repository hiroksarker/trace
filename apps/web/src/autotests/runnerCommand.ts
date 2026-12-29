export type RunnerPlace = 'computer' | 'docker';

export interface RunnerKey {
  token: string;
  workspace: string;
}

/** One word for a shell, whatever is in it. */
const quoted = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** What to paste in a terminal, in Trace's folder, to start a runner. */
export function runnerCommand(place: RunnerPlace, key: RunnerKey, url: string, watch = false, folder = ''): string {
  return place === 'docker'
    ? [`printf '\\nRUNNER_TOKEN=%s\\nRUNNER_WORKSPACE=%s\\n' '${key.token}' '${key.workspace}' >> .env`, 'docker compose --profile runner up -d --build runner'].join(' && \\\n')
    : ['(cd apps/runner && npm ci && npm run build)', `TRACE_URL='${url}' TRACE_TOKEN='${key.token}' TRACE_WORKSPACE='${key.workspace}' node apps/runner/dist/main.js${folder ? ` --projects ${quoted(folder)}` : ''}${watch ? ' --headed' : ''}`].join(' && \\\n');
}
