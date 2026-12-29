/* Loaded by Jest inside a project: it writes down the tests of each file when the file is done. */
import { appendFileSync } from 'node:fs';

module.exports = class {
  onTestResult(_: any, file: any) {
    appendFileSync(process.env.TRACE_REPORT!, `${JSON.stringify({
      file: file.testFilePath, error: file.testExecError ? file.failureMessage : undefined,
      tests: file.testResults.map((t: any) => ({ titles: [...t.ancestorTitles, t.title], status: t.status, ms: t.duration, error: t.failureMessages?.[0], line: t.location?.line })),
    })}\n`);
  }
};
