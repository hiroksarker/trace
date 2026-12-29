import { execFile } from 'node:child_process';
import { type Dirent, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join, relative, resolve, sep } from 'node:path';

/** Finds the git projects in the folders a person gave this runner, and what tests them. Nothing in them is run here. */

export type ToolName = 'playwright' | 'jest' | 'vitest' | 'cypress';

export interface Tool {
  tool: ToolName;
  /** Its folder inside the project; '' for the project itself. */
  dir: string;
}

export interface GitProject {
  path: string;
  name: string;
  branch: string;
  commit: string;
  tools: Tool[];
  /** Where its app most likely answers while someone works on it. */
  site?: string;
}

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', 'venv', '__pycache__', 'Library', 'Pods']);
/** Enough for a folder of folders of projects, and quick in someone's home. */
const DEEP = 4;
const MOST_PROJECTS = 200;
const MOST_FOLDERS = 5000;

const inside = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
const folders = (entries: Dirent[]) => entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)).map((e) => e.name).sort();

/** The folders given with `--projects` and TRACE_PROJECTS. */
export function givenFolders(argv: string[], env: string | undefined): string[] {
  const given = argv.flatMap((a, i) => (a === '--projects' && argv[i + 1] ? [argv[i + 1]] : a.startsWith('--projects=') ? [a.slice(11)] : []));
  const all = [...given, ...(env ?? '').split(delimiter)].filter(Boolean).map((p) => resolve(p.replace(/^~(?=$|[\\/])/, homedir())));
  return [...new Set(all.map((p) => {
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new Error(`There is no folder ${p}`);
    return realpathSync(p);
  }))];
}

export function gitFolders(roots: string[]): string[] {
  const found = new Set<string>();
  let left = MOST_FOLDERS;
  const look = (dir: string, depth: number) => {
    if (left-- <= 0 || found.size >= MOST_PROJECTS) return;
    const entries = inside(dir);
    // A worktree and a submodule have a file called .git.
    if (entries.some((e) => e.name === '.git')) return void found.add(dir);
    if (depth < DEEP) for (const f of folders(entries)) look(join(dir, f), depth + 1);
  };
  for (const r of roots) look(r, 0);
  return [...found];
}

const CONFIG = /^(playwright|jest|vitest|cypress)\.config\.(?:[cm]?[jt]s|json)$/;

export function toolsIn(project: string): Tool[] {
  const found: Tool[] = [];
  let left = MOST_FOLDERS;
  const look = (dir: string, depth: number) => {
    if (left-- <= 0) return;
    const entries = inside(dir);
    const here = new Set<ToolName>();
    for (const e of entries) {
      const m = CONFIG.exec(e.name);
      if (m) here.add(m[1] as ToolName);
    }
    if (entries.some((e) => e.name === 'package.json')) {
      try {
        const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
        if (p.jest || p.dependencies?.jest || p.devDependencies?.jest) here.add('jest');
        if (p.dependencies?.vitest || p.devDependencies?.vitest) here.add('vitest');
      } catch {
        // Not a package.json anyone can read.
      }
    }
    for (const tool of here) found.push({ tool, dir: relative(project, dir).split(sep).join('/') });
    if (depth < DEEP) for (const f of folders(entries)) look(join(dir, f), depth + 1);
  };
  look(project, 0);
  const order: ToolName[] = ['playwright', 'cypress', 'vitest', 'jest'];
  return found.sort((a, b) => order.indexOf(a.tool) - order.indexOf(b.tool) || a.dir.localeCompare(b.dir)).slice(0, 50);
}

/** The port each kind of web project uses unless it is told otherwise. */
const PORTS: [string, number][] = [
  ['next', 3000], ['nuxt', 3000], ['astro', 4321], ['gatsby', 8000], ['@angular/core', 4200], ['react-scripts', 3000], ['@vue/cli-service', 8080], ['@sveltejs/kit', 5173], ['vite', 5173],
];

/** Reads where the app of a project answers from how it is started, without starting it. */
export function siteOf(project: string): string | undefined {
  let left = 500;
  const look = (dir: string, depth: number): string | undefined => {
    if (left-- <= 0) return undefined;
    const entries = inside(dir);
    if (entries.some((e) => e.name === 'package.json')) {
      try {
        const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
        const start = p.scripts?.dev ?? p.scripts?.start ?? '';
        const port = /(?:--port[= ]|\s-p[= ]?|\bPORT=)(\d{2,5})\b/.exec(start)?.[1] ?? PORTS.find(([name]) => p.dependencies?.[name] ?? p.devDependencies?.[name])?.[1];
        if (port && start) return `http://localhost:${port}`;
      } catch {
        // Not a package.json anyone can read.
      }
    }
    if (depth < 2) for (const f of folders(entries)) {
      const found = look(join(dir, f), depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return look(project, 0);
}

const git = (dir: string, ...args: string[]) =>
  new Promise<string>((done) => execFile('git', ['-C', dir, ...args], { timeout: 5000 }, (e, out) => done(e ? '' : out.trim())));

export async function describe(path: string): Promise<GitProject> {
  const [branch, commit] = await Promise.all([git(path, 'branch', '--show-current'), git(path, 'rev-parse', '--verify', 'HEAD')]);
  return { path, name: basename(path), branch, commit, tools: toolsIn(path), site: siteOf(path) };
}
