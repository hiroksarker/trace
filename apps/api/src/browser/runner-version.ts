/** What a runner can do, from its `x-trace-runner` header. One from before the header is 1. */
export const runnerVersion = (header?: string) => (/^[1-9]$/.test(header ?? '') ? Number(header) : 1);

/** The first runner that can answer a login the browser asks for. */
export const ANSWERS_LOGIN = 5;
