#!/usr/bin/env node
/**
 * Writes the developer reference from the code, so it can't drift from it:
 *
 *   docs/reference/ENDPOINTS.md   every API route, who may call it and what it takes (from the controllers)
 *   docs/reference/CLI.md         every `trace` command and MCP tool (from the Go source)
 *   docs/reference/DATABASE.md    every table and column (from a migrated database, read with psql)
 *
 * Usage: [DATABASE_URL=postgres://trace:trace@localhost:5432/trace] node scripts/docs-reference.mjs
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const api = join(root, 'apps/api/src');
const files = readdirSync(api, { recursive: true }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();
const source = Object.fromEntries(files.map((f) => [f, readFileSync(join(api, f), 'utf8')]));
const cell = (s) => s.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();

// ---- endpoints ----

/** The text between the bracket at `open` and the one that closes it, skipping quoted text. */
function inside(text, open) {
  const close = { '(': ')', '{': '}' }[text[open]];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++;
    } else if (text.startsWith('/*', i)) i = text.indexOf('*/', i) + 1;
    else if (text.startsWith('//', i)) i = text.indexOf('\n', i);
    else if (ch === text[open]) depth++;
    else if (ch === close && --depth === 0) return { body: text.slice(open + 1, i), end: i + 1 };
  }
  throw new Error(`unclosed ${text[open]}`);
}

/** DTO classes: name -> its fields, `name` when required and `name?` when not. A name can repeat between files. */
const classes = new Map();
for (const [file, text] of Object.entries(source)) {
  for (const m of text.matchAll(/class (\w+)(?: extends (\w+))? \{/g)) {
    const { body } = inside(text, m.index + m[0].length - 1);
    const fields = [...body.matchAll(/(?:^|[\s)])(\w+)([!?]):\s/g)].map((f) => f[1] + (f[2] === '?' ? '?' : ''));
    classes.set(`${file}#${m[1]}`, { fields, parent: m[2] });
    if (!classes.has(m[1])) classes.set(m[1], { fields, parent: m[2] });
  }
}
const fieldsOf = (file, name) => {
  const c = classes.get(`${file}#${name}`) ?? classes.get(name);
  return c ? [...(c.parent ? fieldsOf(file, c.parent) : []), ...c.fields] : [];
};

const VERB = /@(Get|Post|Put|Patch|Delete)\((?:'([^']*)')?\)/;
function routes(file) {
  const text = source[file];
  const out = [];
  for (const c of text.matchAll(/@Controller\((?:'([^']*)')?\)/g)) {
    const open = text.indexOf('{', text.indexOf('class ', c.index));
    const { body } = inside(text, open);
    // Walk the class's members: comments and decorators gather until the method they belong to.
    let i = 0;
    let doc = '';
    let decorators = '';
    while (i < body.length) {
      const rest = body.slice(i);
      let m;
      if ((m = /^\s+/.exec(rest))) i += m[0].length;
      else if ((m = /^\/\*\*([\s\S]*?)\*\//.exec(rest))) (doc = m[1].replace(/^\s*\* ?/gm, ' ')), (i += m[0].length);
      else if ((m = /^\/\/.*|^\/\*[\s\S]*?\*\//.exec(rest))) i += m[0].length;
      else if ((m = /^@\w+/.exec(rest))) {
        const end = rest[m[0].length] === '(' ? inside(body, i + m[0].length).end : i + m[0].length;
        decorators += `${body.slice(i, end)} `;
        i = end;
      } else if ((m = /^(?:(?:public|private|protected|static|async|readonly)\s+)*(\w+)\s*\(/.exec(rest))) {
        const params = inside(body, i + m[0].length - 1);
        const start = body.indexOf('{', params.end);
        const verb = VERB.exec(decorators);
        if (verb) {
          const perm = /@Perm\(([\s\S]*?)\)\s/.exec(decorators)?.[1];
          const role = /@MinRole\('(\w+)'\)/.exec(decorators)?.[1];
          const path = ['v1', c[1], verb[2]].filter(Boolean).join('/').replace(/^v1\/health$/, 'health');
          const body_ = /@Body\([^)]*\)\s*\w+\??:\s*(\w+)/.exec(params.body)?.[1];
          const query = [
            ...[...params.body.matchAll(/@Query\(\)\s*\w+\??:\s*(\w+)/g)].flatMap((q) => fieldsOf(file, q[1])),
            ...[...params.body.matchAll(/@Query\('(\w+)'/g)].map((q) => `${q[1]}?`),
          ];
          out.push({
            method: verb[1].toUpperCase(), path: `/${path}`, name: m[1], doc: cell(doc),
            open: /@Public\(/.test(decorators), role, perm: perm && /^\[?'/.test(perm) ? perm.replace(/[[\]'\s]/g, '').split(',') : perm ? ['by body'] : null,
            query, fields: body_ ? fieldsOf(file, body_) : [],
          });
        }
        doc = '';
        decorators = '';
        i = inside(body, start).end;
      } else {
        // A property: skip to its end.
        const semi = body.indexOf(';', i);
        i = semi < 0 ? body.length : semi + 1;
        doc = '';
        decorators = '';
      }
    }
  }
  return out;
}

const words = (name) => name.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, (c) => c.toUpperCase());
/** What the guards check: see auth.guard.ts and access.guard.ts. */
function access(r) {
  if (r.open) return 'Anyone';
  const role = r.role ?? (r.method === 'GET' ? 'viewer' : 'member');
  const onProject = r.perm || /:(key|ref|caseRef|itemRef)\b/.test(r.path);
  const perms = r.perm ?? (onProject ? [r.method === 'GET' ? 'browse' : 'edit_items'] : []);
  const needs = perms.map((p) => (p === 'by body' ? 'depends on the body' : `\`${p}\``)).join(' and ');
  return r.role ? [role, needs].filter(Boolean).join(', ') : needs || role;
}

/** A method named with one word, such as `get`, says little alone, so its route's last word goes with it. */
const does = (r) => r.doc || (/[A-Z]/.test(r.name) ? words(r.name) : `${words(r.name)}: ${r.path.split('/').filter((p) => p && !p.startsWith(':')).at(-1).replace(/-/g, ' ')}`);

let count = 0;
let endpoints = '';
for (const file of files.filter((f) => f.endsWith('.controller.ts'))) {
  const list = routes(file);
  if (!list.length) continue;
  count += list.length;
  endpoints += `\n## ${file.replace('.controller.ts', '')}\n\n[\`apps/api/src/${file}\`](../../apps/api/src/${file})\n\n| Method | Path | Needs | Does | Takes |\n| --- | --- | --- | --- | --- |\n`;
  for (const r of list) {
    const takes = [r.query.length && `Query: ${r.query.map((f) => `\`${f}\``).join(', ')}`, r.fields.length && `Body: ${r.fields.map((f) => `\`${f}\``).join(', ')}`].filter(Boolean).join('<br>');
    endpoints += `| ${r.method} | \`${r.path}\` | ${access(r)} | ${does(r)} | ${takes} |\n`;
  }
}
writeFileSync(join(root, 'docs/reference/ENDPOINTS.md'), `# Endpoint reference

Every route of the Trace API: ${count} of them, by module. The [API guide](../API.md) explains how to sign in and call
them, with examples.

> Written from the code by \`node scripts/docs-reference.mjs\`. Change the code and run it again rather than editing this file.

**Needs** is what the caller must have:

- **Anyone**: no Trace sign-in. Some check something else, such as a webhook's signature.
- A workspace role: \`viewer\`, \`member\`, \`admin\` or \`owner\`, or a higher one.
- A project permission, such as \`edit_items\`. [People, roles and security](../guide/people-and-security.md) lists which role has which.
  Workspace owners and admins have them all, and workspace viewers can only read, whatever their project role. Some services check more, such as an app's
  administrator or a comment's author.

**Takes** lists the query and body fields. One ending in \`?\` is optional. Fields that aren't listed are refused.
${endpoints}`);

// ---- the trace command and its MCP tools ----

const go = (f) => readFileSync(join(root, 'services', f), 'utf8');
const usage = /const usage = `([\s\S]*?)`\n/.exec(go('cmd/trace/main.go'))[1];
/** The help text, a table for each group: a deeper-indented line continues the one before, and two spaces start its explanation. */
let commands = '';
let commandCount = 0;
for (const block of usage.split('\n\n').slice(1)) {
  const [head, ...lines] = block.split('\n');
  if (!lines.some((l) => l.startsWith('  trace '))) continue;
  const rows = [];
  for (const line of lines.filter((l) => l.trim())) {
    if (line.startsWith('  trace ')) {
      const [, form, says = ''] = /^ {2}(.*?)(?: {2,}(.*))?$/.exec(line);
      rows.push({ form, says });
    } else {
      const last = rows.at(-1);
      const text = line.trim();
      // The rest of a long form starts with an option; anything else explains.
      if (/^\[?--|^\[/.test(text) && !last.says) last.form += ` ${text}`;
      else last.says += ` ${text}`;
    }
  }
  commandCount += rows.length;
  commands += `\n### ${head}\n\n| Command | Does |\n| --- | --- |\n${rows.map((r) => `| \`${cell(r.form)}\` | ${cell(r.says).replace(/</g, '&lt;').replace(/^./, (c) => c.toUpperCase())} |`).join('\n')}\n`;
}

const mcp = go('cmd/trace/mcp.go');
const structs = new Map();
for (const text of [go('internal/client/ops.go'), mcp]) {
  for (const m of text.matchAll(/(?:^|\n)\s*(?:type )?(\w+)\s+struct ?\{([^}]*)\}/g)) structs.set(m[1], m[2]);
}
const inputs = (name) => structs.get(name).split('\n').flatMap((line) => {
  const embedded = /^\s*client\.(\w+)\s*$/.exec(line);
  if (embedded) return inputs(embedded[1]);
  const field = /`json:"(\w+)(,omitempty)?"/.exec(line);
  return field ? [`\`${field[1]}${field[2] ? '?' : ''}\``] : [];
});
const tools = [...mcp.matchAll(/tool\(s, "(\w+)", ("(?:[^"\\]|\\.)*"),\s*func\(ctx context\.Context, \w+ (\w+)\)/g)].map((m) => ({ name: m[1], says: JSON.parse(m[2]), takes: inputs(m[3]) }));
if (tools.length !== mcp.match(/\ttool\(s, "/g).length) throw new Error('a tool in mcp.go is written in a way this script cannot read');
writeFileSync(join(root, 'docs/reference/CLI.md'), `# Command and tool reference

Every form of the \`trace\` command and every tool \`trace mcp\` gives to AI agents. [The trace command and AI agents](../CLI.md)
explains how to install it and sign in, with examples.

> Written from the code by \`node scripts/docs-reference.mjs\`. Change the code and run it again rather than editing this file.

- [Commands](#commands)
- [MCP tools](#mcp-tools)

## Commands

Words in capitals are yours to fill in. \`[ ]\` is optional, \`...\` may repeat, and \`|\` means one or the other.
\`KEY\` is a project such as \`WEB\`, and \`REF\` a ticket such as \`WEB-12\`. Every command prints JSON.
${commands}
## MCP tools

${tools.length} tools. A name ending in \`?\` is optional.

| Tool | Does | Takes |
| --- | --- | --- |
${tools.map((t) => `| \`${t.name}\` | ${cell(t.says)} | ${t.takes.join(', ')} |`).join('\n')}
`);

// ---- database ----

const url = process.env.DATABASE_URL ?? 'postgres://trace:trace@localhost:5432/trace';
const query = (sql) => JSON.parse(execFileSync('psql', ['-At', url, '-c', `SELECT coalesce(json_agg(t), '[]') FROM (${sql}) t`], { encoding: 'utf8', maxBuffer: 1 << 26 }));

/** Every table, by purpose. A new table fails the script until it has a line here. */
const GROUPS = {
  'People and access': {
    workspaces: 'A team. Everything belongs to one.',
    workspace_features: 'Which optional features a workspace turned on or off.',
    accounts: 'A person who can sign in, across workspaces.',
    users: "An account's membership of one workspace, with its role and settings.",
    tokens: 'Session, personal and agent tokens, as hashes.',
    account_emails: 'Invite and password emails waiting to be sent.',
    account_mfa: 'Two-step sign-in: the encrypted secret an authenticator app shares, and hashed recovery codes.',
    sso_identities: 'Google, Microsoft and SAML accounts linked to a Trace account.',
    sso_requests: 'Sign-ins with Google, Microsoft or SAML that are under way.',
    request_keys: 'Changes a device sent with a key, and their answers, so one sent twice is made once. Kept 60 days.',
    project_roles: "A project's roles and what each may do.",
    project_members: 'Who has which role in a project, until when, and who is blocked (no role).',
    project_groups: 'Which groups have which role in a project, and until when.',
    user_groups: 'Groups of people that projects can let in together.',
    user_group_members: 'Who is in which group.',
    audit_events: 'The audit log. A trigger refuses updates and deletes.',
  },
  'Planning': {
    projects: 'A project, its next numbers and its own rules.',
    work_items: 'Epics, stories, tasks, bugs and subtasks.',
    acceptance_criteria: "A ticket's acceptance criteria, in order.",
    work_item_links: 'Links between tickets: blocks, relates, duplicates, found in and so on.',
    item_links: 'Code linked to a ticket: branches, commits, pull requests, builds and deployments.',
    components: 'Parts of the product, with a lead.',
    work_item_components: 'Which components a ticket is in.',
    sprints: 'Sprints with their goal, report, review and retrospective.',
    sprint_items: 'Every sprint a ticket has been in, and when it left. A trigger keeps it.',
    teams: "A project's teams: capacity, and which tickets are theirs.",
    team_members: 'Who is on which team.',
    sprint_team_plans: "A team's capacity and notes for one sprint.",
    sprint_reports: "Each team's report as it stood when the sprint closed.",
    product_goals: 'The Product Goal and earlier ones.',
    boards: 'Boards with their filter and columns.',
    releases: 'Releases, which are also test milestones.',
    release_links: "A release's related work.",
    release_approvers: 'Who was asked to approve a release, and their answer.',
  },
  'Project plan': {
    plan_records: 'Register entries: risks, changes, stakeholders, suppliers, decisions, assumptions and lessons.',
    plan_record_items: 'The tickets that carry out a register entry.',
    plan_budgets: "A project's currency, hourly rate, dates and money set aside.",
    plan_costs: 'Planned and recorded costs.',
    plan_baselines: 'The scope, dates and budget kept to compare later plans with.',
    plan_tailoring: 'Processes a project left out or does elsewhere, and why.',
    plan_docs: 'Which Wiki page is the charter, the quality plan and so on.',
    plan_drafts: 'What the model proposed for the plan, and what a person decided.',
  },
  'Tickets: activity and personal settings': {
    item_comments: 'Comments and replies.',
    item_comment_reactions: 'Reactions to comments.',
    item_attachments: 'Files on tickets, with their bytes.',
    item_worklogs: 'Logged work.',
    item_watchers: 'Who watches a ticket.',
    item_stars: 'Who starred a ticket.',
    item_views: 'What each person opened lately.',
    pinned_fields: 'The fields each person keeps on top.',
  },
  'Workflow and fields': {
    workflow_states: "A project's statuses, each in a stage, with the rules for entering it.",
    workflow_transitions: 'Which status may move to which.',
    item_types: 'Issue types, each based on epic, story, task or bug.',
    custom_fields: 'Custom fields. Their values are in `work_items.fields`.',
    create_forms: 'The Create form for each issue type.',
    checklists: 'Checklists such as a Definition of Done.',
    item_checks: 'Ticked checklist lines.',
  },
  'Testing': {
    test_cases: 'Test cases with steps, folder and review status.',
    shared_steps: 'Steps written once and used in many test cases.',
    test_result_rows: 'The result of each row of test data in a run.',
    case_items: 'Which tickets a case tests.',
    criterion_coverage: 'Which criteria a case covers.',
    test_runs: 'Manual, CI, browser and imported runs.',
    test_results: "Each test's result in a run, with earlier attempts.",
    result_statuses: "A project's own result statuses.",
    run_plans: 'Test plans that hold several runs.',
    run_triage: "A run's failures, grouped by cause.",
    test_plans: "A milestone's written plan and sign-off.",
    test_charters: 'Exploratory sessions.',
    browser_jobs: 'Cases waiting for, or claimed by, a browser runner.',
    result_shots: 'Screenshots from browser runs.',
    result_videos: 'Videos from browser runs, the newest of each test.',
    result_moves: 'What each test in a browser run did, and on which page, for the map of the run.',
    runner_folders: 'The git projects each runner has on its computer. Only its owner may choose from them.',
    code_projects: 'Git projects whose own tests a project runs, on the computer of the person who chose them.',
    code_tests: 'The tests in their code, when it was last read.',
    code_plans: 'What a runner read in the code of a git project: its pages, fields, rules and messages. Never the code.',
    code_plan_tests: 'The tests that follow from it, by use case.',
    live_screens: 'What each running browser test shows right now. Gone when the test ends.',
    run_pages: 'A picture of each page a browser run opened, for its map.',
    browser_runners: 'Runners that asked for work, and when they last did.',
    test_environments: 'Where an app under test runs, with its values. Secrets are encrypted.',
    test_suites: 'Named sets of tests to run together.',
    test_suite_cases: 'Cases picked by hand for a suite.',
    suite_schedules: 'When a suite runs by itself.',
    app_explorations: 'What a runner saw walking through an app.',
    exploration_drafts: 'Tests drafted from an exploration, waiting for a person.',
    exploration_pictures: 'A picture of each page a runner saw while exploring.',
    test_pictures: 'How pages should look: the approved picture, and the newest one that differs.',
    step_heals: 'Buttons and fields found under a new name, and what a person decided.',
  },
  'AI': {
    ai_settings: "A workspace's model and encrypted key.",
    ai_drafts: 'Drafted cases waiting for a person, and why the rejected ones were.',
    ai_calls: "Each request to the model: feature, prompt version, time, tokens and outcome, never the words.",
    test_designs: 'Requirements written down from a ticket, with the checks on them.',
    ai_evals: 'Evaluations of an AI feature, with the decision.',
    ai_quality_gates: "A project's bars for evaluations.",
    release_briefs: 'Go or no-go briefs.',
    item_code_insights: "Summaries of a ticket's linked code.",
  },
  'Wiki': {
    doc_pages: 'Pages, with the shared live draft.',
    doc_page_versions: 'Every saved version.',
    doc_comments: 'Comments on a page or a passage.',
    doc_refs: 'What each page mentions: tickets, cases and pages.',
    doc_attachments: 'Files on pages, with their bytes.',
    doc_shortcuts: "A space's shortcuts.",
    doc_space_stars: 'Spaces a person follows.',
    doc_views: 'Pages a person viewed.',
    confluence_links: 'Confluence spaces kept in step.',
    confluence_syncs: 'Each run of a Confluence sync.',
  },
  'Code and imports': {
    github_settings: "A workspace's GitHub webhook secret, encrypted.",
    project_repositories: 'Connected repositories and organizations, and whether they work.',
    commit_files: 'Files each pushed commit changed, for test picks.',
    unlinked_commits: 'Commits that name no ticket.',
    external_refs: 'Which imported record became which Trace record, and its last seen values.',
    jira_settings: 'The Jira connection, with an encrypted token.',
    jira_links: 'Links of copied Jira issues, waiting until both tickets are here.',
    signups: 'Emails that asked for an account on a server where the owner approves each one, and the link sent to each.',
    access_requests: 'Who asked to use this server, for which workspace, and what its owner decided.',
    testrail_settings: 'The TestRail connection, with an encrypted key.',
    import_syncs: 'Each run of a Jira copy, so it can carry on where it stopped.',
    project_copy_targets: 'The other Trace a project is copied to, with an encrypted token, and how the last copy went.',
    project_copies: 'Projects that came from another Trace.',
    project_copy_rows: 'Each row a copy brought, as it left it, so what was changed here since stays.',
  },
  'Apps and automation': {
    app_installs: 'Installed apps, with the address and signing secret encrypted.',
    app_deliveries: 'What was sent to each app, and the answer. Also the retry queue.',
    automation_rules: 'Automation rules.',
    automation_runs: 'What each rule did.',
    automation_hits: 'Which tickets a scheduled rule already acted on.',
  },
  'Search, history and notifications': {
    saved_queries: 'Saved searches.',
    dashboards: 'Custom dashboards and their widgets.',
    history: 'Every change to a ticket, case, run, release or sprint, with who did it.',
    notification_queue: 'Changes nobody has been told about yet, filled by a trigger on `history`.',
    notifications: "Each person's inbox, and the state of its emails.",
    schema_migrations: 'Which migrations ran.',
  },
};

const columns = query(`SELECT c.relname AS "table", a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS required,
    (SELECT string_agg(f.confrelid::regclass::text, ', ') FROM pg_constraint f WHERE f.conrelid = c.oid AND f.contype = 'f' AND a.attnum = ANY(f.conkey)) AS refs,
    EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p' AND a.attnum = ANY(k.conkey)) AS pk
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped WHERE c.relkind = 'r' ORDER BY c.relname, a.attnum`);
const triggers = query(`SELECT t.tgrelid::regclass::text AS "table", t.tgname AS name, p.proname AS calls FROM pg_trigger t
  JOIN pg_proc p ON p.oid = t.tgfoid WHERE NOT t.tgisinternal ORDER BY 1, 2`);
const tables = [...new Set(columns.map((c) => c.table))];
const named = Object.values(GROUPS).flatMap((g) => Object.keys(g));
const missing = [...tables.filter((t) => !named.includes(t)), ...named.filter((t) => !tables.includes(t)).map((t) => `${t} (no longer there)`)];
if (missing.length) throw new Error(`update GROUPS in ${relative(root, fileURLToPath(import.meta.url))} for: ${missing.join(', ')}`);

const migrations = readdirSync(join(root, 'db/migrations')).filter((f) => f.endsWith('.sql')).sort();
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/ /g, '-');
let db = `# Database reference

Every table in Trace: ${tables.length} of them, made by the ${migrations.length} files in [\`db/migrations\`](../../db/migrations), up to
\`${migrations.at(-1)}\`. [Architecture](../ARCHITECTURE.md#5-data-model) explains how they fit together and the rules behind them.

> Written from a migrated database by \`node scripts/docs-reference.mjs\`. Add a migration and run it again rather than editing this file.

**Bold** columns are the primary key, *italic* ones may be empty, and an arrow names the table a column points to.

${Object.keys(GROUPS).map((g) => `- [${g}](#${slug(g)})`).join('\n')}
- [Triggers](#triggers)
`;
for (const [group, list] of Object.entries(GROUPS)) {
  db += `\n## ${group}\n`;
  for (const [table, what] of Object.entries(list)) {
    db += `\n### ${table}\n\n${what}\n\n`;
    db += `${columns.filter((c) => c.table === table).map((c) => {
      const name = c.pk ? `**${c.name}**` : c.required ? c.name : `*${c.name}*`;
      return `${name} \`${c.type.replace('timestamp with time zone', 'timestamptz')}\`${c.refs ? ` → [${c.refs}](#${c.refs})` : ''}`;
    }).join(' · ')}\n`;
  }
}
db += `\n## Triggers\n\n| Table | Trigger | Calls |\n| --- | --- | --- |\n${triggers.map((t) => `| \`${t.table}\` | \`${t.name}\` | \`${t.calls}()\` |`).join('\n')}\n`;
writeFileSync(join(root, 'docs/reference/DATABASE.md'), db);
console.log(`${count} endpoints, ${commandCount} commands, ${tools.length} tools and ${tables.length} tables written to docs/reference`);
