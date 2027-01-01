import { expect, test } from 'vitest';
import { TEST_TOOLS, ciSettings, uploadCommand } from './testTools';

test('there are steps for every tool, each ending in an upload', () => {
  expect(TEST_TOOLS.map((t) => t.id)).toEqual(['playwright', 'cypress', 'webdriverio', 'selenium', 'appium', 'junit', 'pytest', 'cucumber', 'robot']);
  for (const tool of TEST_TOOLS) {
    expect(tool.ways.length, tool.name).toBeGreaterThan(0);
    // A tool with one way needs no name for it; with several, each has one.
    expect(tool.ways.every((w) => (tool.ways.length > 1) === Boolean(w.name)), tool.name).toBe(true);
    for (const way of tool.ways) {
      expect(way.steps.length, `${tool.name} ${way.name}`).toBeGreaterThan(0);
      expect(way.steps.every((s) => s.do && s.code), `${tool.name} ${way.name}`).toBe(true);
      expect(way.upload, `${tool.name} ${way.name}`).toBeTruthy();
    }
  }
});

test('the upload command names the project and what the tool wrote', () => {
  const tool = (id: string) => TEST_TOOLS.find((t) => t.id === id)!;
  expect(uploadCommand('SHOP', tool('playwright').ways[0])).toBe('trace upload SHOP reports/junit.xml');
  expect(uploadCommand('SHOP', tool('cypress').ways[0])).toBe('trace upload SHOP reports');
  // A pattern stays in quotes, so the shell leaves it to trace.
  expect(uploadCommand('SHOP', tool('junit').ways[0])).toBe('trace upload SHOP "target/surefire-reports/TEST-*.xml"');
});

test('the settings for CI hold the address, the token and the workspace', () => {
  expect(ciSettings({ token: 'trc_made_up', workspace: 'w-1' }, 'https://trace.example.com')).toBe(
    "TRACE_URL='https://trace.example.com'\nTRACE_TOKEN='trc_made_up'\nTRACE_WORKSPACE='w-1'",
  );
});
