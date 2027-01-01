import tools from './testTools.json';

/** One way to get a tool's results: the steps that make its report, and what to upload. */
export type ToolWay = { name: string; checked: string; steps: { do: string; file?: string; code: string }[]; upload: string };
export type TestTool = { id: string; name: string; about: string; ways: ToolWay[]; know: string[] };

/** The test tools Trace has steps for. `trace tools` prints the same ones, from a copy of the file. */
export const TEST_TOOLS: TestTool[] = tools;

/** The command that sends a way's results to a project. */
export const uploadCommand = (projectKey: string, way: ToolWay) => `trace upload ${projectKey} ${way.upload}`;

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** What a CI system keeps as secrets, so the trace command is signed in there. */
export const ciSettings = (key: { token: string; workspace: string }, origin: string) =>
  [`TRACE_URL=${quote(origin)}`, `TRACE_TOKEN=${quote(key.token)}`, `TRACE_WORKSPACE=${quote(key.workspace)}`].join('\n');
