import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type pg from 'pg';
import { accessFor } from '../access/access.guard.js';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { CollabService } from '../docs/collab.js';
import { EventsService } from '../events/events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { merge, rowKey, same, translate, unsafeUrl, type Row } from './merge.js';
import { COPY, inProject, keyOf, PROJECT_COLUMNS, type CopyTable } from './tables.js';

export interface RowsReport {
  created: number;
  updated: number;
  /** Rows with a field that was changed here since the last copy, and stays. */
  kept: string[];
  /** Such as `WEB-12 is WEB-15 there`, when a number was already used here. */
  renumbered: string[];
  warnings: string[];
  /** Rows whose file has not arrived, by the sender's id. */
  files: string[];
}

interface Copy { project_id: string; key: string; people: Record<string, string>; run: number }
interface Known { source_key: string; row_key: string; snapshot: Row | null }
interface Shape { columns: Map<string, { required: boolean }>; refs: Map<string, string> }

/** What a new project gets by itself and a copy brings its own of. */
const SEEDED = ['boards', 'workflow_states', 'item_types'];
const ELSEWHERE = 'this project is already on that Trace, in another workspace; choose that workspace';
const FIXED = new Set(['id', 'project_id', 'number', 'created_at']);

/**
 * Takes a project that another Trace sends, table by table. Rows keep their ids, so everything that points at
 * them still does. A row that points at something outside this copy loses that link, so a copy can never reach
 * into another project or workspace.
 */
@Injectable()
export class ReceiveService {
  private shapes: Promise<Map<string, Shape>> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly collab: CollabService,
  ) {}

  /** Finds the project this one was copied to before, or makes it. */
  async start(ctx: RequestContext, dto: { sourceId: string; key: string; name: string; people: Record<string, string> }) {
    const { rows: own } = await this.db.query('SELECT 1 FROM projects WHERE id = $1', [dto.sourceId]);
    if (own[0]) throw new ConflictException('this is the Trace the project is already on; give the address of another one');
    const { rows: members } = await this.db.query('SELECT id FROM users WHERE workspace_id = $1', [ctx.workspaceId]);
    const here = new Set(members.map((m) => m.id as string));
    const people = Object.fromEntries(Object.entries(dto.people).filter(([, id]) => here.has(id)));

    const { rows: before } = await this.db.query(
      'SELECT p.key FROM project_copies c JOIN projects p ON p.id = c.project_id WHERE p.workspace_id = $1 AND c.source_id = $2',
      [ctx.workspaceId, dto.sourceId],
    );
    const { rows: elsewhere } = before[0] ? { rows: [] } : await this.db.query('SELECT 1 FROM project_copies WHERE source_id = $1', [dto.sourceId]);
    if (elsewhere[0]) throw new ConflictException(ELSEWHERE);
    let key = before[0]?.key as string | undefined;
    if (key) {
      const access = await accessFor(this.db, ctx.workspaceId, ctx.userId, key);
      if (!access?.permissions.includes('administer')) throw new ForbiddenException(`you need the "Administer project" permission in ${key}`);
    } else {
      const { rows: taken } = await this.db.query('SELECT 1 FROM projects WHERE workspace_id = $1 AND key = $2', [ctx.workspaceId, dto.key]);
      if (taken[0]) throw new ConflictException(`there is already another project with the key ${dto.key} there; choose another key for the copy`);
      const made = await this.projects.create(ctx, { key: dto.key, name: dto.name, access: 'private' });
      await this.db.tx(async (tx) => {
        for (const table of SEEDED) await tx.query(`DELETE FROM ${table} WHERE project_id = $1`, [made.id]);
        await tx.query('INSERT INTO project_copies (project_id, source_id, run, copied_by) VALUES ($1, $2, 0, $3)', [made.id, dto.sourceId, ctx.actor]);
      });
      key = dto.key;
    }
    const { rows } = await this.db.query(
      `UPDATE project_copies c SET run = run + 1, people = $3, copied_by = $4, started_at = now(), finished_at = NULL
       FROM projects p WHERE p.id = c.project_id AND p.workspace_id = $1 AND c.source_id = $2 RETURNING c.run, c.history_to`,
      [ctx.workspaceId, dto.sourceId, people, ctx.actor],
    );
    return { key, run: rows[0].run as number, historyFrom: Number(rows[0].history_to), again: Boolean(before[0]) };
  }

  /** Every table's columns, and what each one points to. */
  private shape(): Promise<Map<string, Shape>> {
    this.shapes ??= (async () => {
      const { rows } = await this.db.query(
        `SELECT c.relname AS table, a.attname AS column, a.attnotnull AS required, f.confrelid::regclass::text AS ref
         FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
         LEFT JOIN pg_constraint f ON f.contype = 'f' AND f.conrelid = c.oid AND f.conkey = ARRAY[a.attnum]
         WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relname = ANY($1) ORDER BY a.attnum`,
        [[...Object.keys(COPY), 'projects']],
      );
      const out = new Map<string, Shape>();
      for (const r of rows) {
        const s = out.get(r.table) ?? { columns: new Map(), refs: new Map() };
        s.columns.set(r.column, { required: r.required });
        if (r.ref) s.refs.set(r.column, r.ref);
        out.set(r.table, s);
      }
      return out;
    })();
    this.shapes.catch(() => (this.shapes = null));
    return this.shapes;
  }

  private async copy(tx: Queryable, ctx: RequestContext, key: string, run: number): Promise<Copy> {
    const { rows } = await tx.query(
      `SELECT c.project_id, p.key, c.people, c.run FROM project_copies c JOIN projects p ON p.id = c.project_id
       WHERE p.workspace_id = $1 AND p.key = $2 FOR UPDATE OF c`,
      [ctx.workspaceId, key.toUpperCase()],
    );
    if (!rows[0]) throw new NotFoundException(`${key} is not a copy of another project`);
    if (rows[0].run !== run) throw new ConflictException('another copy of this project started, so this one stopped');
    return rows[0] as Copy;
  }

  async rows(ctx: RequestContext, key: string, dto: { run: number; table: string; rows: Row[]; later?: boolean }): Promise<RowsReport> {
    const { table } = dto;
    const isProject = table === 'projects';
    const spec: CopyTable | undefined = isProject ? {} : Object.hasOwn(COPY, table) ? COPY[table] : undefined;
    if (!spec) throw new BadRequestException(`${table} is not something a copy brings`);
    const shape = (await this.shape()).get(table)!;
    const pk = isProject ? ['id'] : keyOf(table);
    const report: RowsReport = { created: 0, updated: 0, kept: [], renumbered: [], warnings: [], files: [] };
    const reset: string[] = [];

    await this.db.tx(async (tx) => {
      await tx.query("SET LOCAL timezone = 'UTC'");
      const copy = await this.copy(tx, ctx, key, dto.run);
      const ids = await this.ids(tx, copy);
      const columns = [...shape.columns.keys()].filter((c) =>
        c !== spec.file?.column && !spec.skip?.includes(c) && dto.rows.some((r) => c in r) && (!isProject || c === 'id' || PROJECT_COLUMNS.includes(c)));

      // The sender's name for each row, before its ids are changed to the ones here.
      const incoming = new Map(dto.rows.map((r) => [rowKey(r, pk), translate(r, ids)]));
      const refs = await this.checkRefs(tx, table, spec, shape, copy, incoming, dto.later);
      report.warnings.push(...refs);

      const { rows: knownRows } = await tx.query<Known>(
        'SELECT source_key, row_key, snapshot FROM project_copy_rows WHERE project_id = $1 AND table_name = $2 AND source_key = ANY($3)',
        [copy.project_id, table, [...incoming.keys()]],
      );
      const known = new Map(knownRows.map((k) => [k.source_key, k]));
      if (isProject) {
        for (const [source, row] of incoming) {
          row.id = copy.project_id;
          if (!known.has(source)) known.set(source, { source_key: source, row_key: copy.project_id, snapshot: null });
        }
      }

      const made = new Set<string>();
      const fresh = new Map([...incoming].filter(([source]) => !known.has(source)));
      if (fresh.size && !dto.later) {
        for (const [source, k] of await this.insert(tx, table, spec, pk, columns, copy, fresh, made, report)) known.set(source, k);
      }

      // Now the ones that were here: from an earlier copy, or because there is one with the same name.
      const old = [...incoming].filter(([source]) => known.has(source) && !made.has(source));
      if (old.length && !spec.addOnly) {
        const now = await this.current(tx, table, spec, pk, columns, copy, old.map(([source]) => known.get(source)!.row_key));
        const change = (dto.later ? spec.later! : columns).filter((c) => !FIXED.has(c) && !pk.includes(c) && columns.includes(c));
        for (const [source, row] of old) {
          const k = known.get(source)!;
          const here = now.get(k.row_key);
          if (!here) continue; // taken away here, so it stays away
          const m = merge(change, here, k.snapshot ?? here, row, spec.together);
          if (m.kept.length) report.kept.push(label(copy.key, table, spec, here, m.kept));
          if (Object.keys(m.set).length) {
            const after = await this.update(tx, table, pk, k.row_key, m.set, columns);
            if (!after) report.warnings.push(`${label(copy.key, table, spec, here)} could not be updated, because something else here has the same name`);
            else {
              if (!dto.later && !isProject && Object.keys(m.set).some((c) => !same(after[c], here[c]))) report.updated++;
              for (const c of Object.keys(m.set)) m.snapshot[c] = after[c];
              if (table === 'doc_pages' && ('body' in m.set || 'content' in m.set)) reset.push(k.row_key);
            }
          }
          k.snapshot = k.snapshot ? m.snapshot : { ...here, ...m.snapshot };
        }
      }

      const seen = [...incoming.keys()].map((s) => known.get(s)).filter((k): k is Known => !!k);
      if (seen.length) {
        await tx.query(
          `INSERT INTO project_copy_rows (project_id, table_name, source_key, row_key, snapshot, run)
           SELECT $1, $2, r.source_key, r.row_key, r.snapshot, $4 FROM jsonb_to_recordset($3::jsonb) AS r(source_key text, row_key text, snapshot jsonb)
           ON CONFLICT (project_id, table_name, source_key) DO UPDATE SET row_key = excluded.row_key, snapshot = excluded.snapshot, run = excluded.run`,
          [copy.project_id, table, JSON.stringify(seen), copy.run],
        );
      }
      if (spec.number?.next) {
        await tx.query(
          `UPDATE projects SET ${spec.number.next} = GREATEST(${spec.number.next}, (SELECT COALESCE(max(number), 0) + 1 FROM ${table} WHERE project_id = $1)) WHERE id = $1`,
          [copy.project_id],
        );
      }
      if (spec.file && seen.length) {
        const { rows } = await tx.query(`SELECT id FROM ${table} WHERE id = ANY($1::uuid[]) AND COALESCE(octet_length(${spec.file.column}), 0) = 0`, [seen.map((k) => k.row_key)]);
        const empty = new Set(rows.map((r) => r.id as string));
        report.files = seen.filter((k) => empty.has(k.row_key)).map((k) => k.source_key);
      }
    });
    for (const page of reset) await this.collab.drop(page);
    return report;
  }

  /** What each of the sender's ids is here, for people and for rows that were here under another id. */
  private async ids(tx: Queryable, copy: Copy) {
    const { rows } = await tx.query(
      `SELECT source_key, row_key FROM project_copy_rows WHERE project_id = $1 AND source_key <> row_key AND position('|' in source_key) = 0`,
      [copy.project_id],
    );
    return new Map<string, string>([...Object.entries(copy.people), ...rows.map((r): [string, string] => [r.source_key, r.row_key])]);
  }

  /**
   * Lets a row point only at rows this copy brought and at people of this workspace. Anything else is emptied,
   * or the row is left out when it can't do without.
   */
  private async checkRefs(tx: Queryable, table: string, spec: CopyTable, shape: Shape, copy: Copy, incoming: Map<string, Row>, later?: boolean) {
    const warnings: string[] = [];
    const wanted = new Map<string, Set<string>>();
    const targetOf = (column: string, row: Row) =>
      table === 'external_refs' && column === 'entity_id' ? (row.entity_type === 'work_item' ? 'work_items' : 'test_cases') : shape.refs.get(column);
    const pointing = [...shape.refs.keys(), ...(table === 'external_refs' ? ['entity_id'] : [])];
    for (const row of incoming.values()) {
      for (const c of pointing) {
        const target = targetOf(c, row);
        if (target && COPY[target] && row[c]) (wanted.get(target) ?? wanted.set(target, new Set()).get(target)!).add(String(row[c]));
      }
    }
    const found = new Map<string, Set<string>>([['users', new Set(Object.values(copy.people))]]);
    for (const [target, keys] of wanted) {
      const { rows } = await tx.query(
        'SELECT row_key FROM project_copy_rows WHERE project_id = $1 AND table_name = $2 AND row_key = ANY($3)', [copy.project_id, target, [...keys]],
      );
      found.set(target, new Set(rows.map((r) => r.row_key as string)));
    }
    let dropped = 0;
    for (const [source, row] of incoming) {
      let fits = true;
      if (shape.columns.has('project_id')) row.project_id = copy.project_id;
      for (const c of pointing) {
        const target = targetOf(c, row);
        if (!row[c] || target === 'projects' || found.get(target ?? '')?.has(String(row[c]))) continue;
        if (shape.columns.get(c)!.required || (keyOfRow(table).includes(c) && !later)) fits = false;
        row[c] = null;
      }
      for (const [c, v] of Object.entries(row)) if (/url$/.test(c) && unsafeUrl(v)) fits = false;
      if (!fits) {
        incoming.delete(source);
        // A reaction or a team place of someone who isn't a member here has nowhere to go.
        if (!spec.key) dropped++;
      }
    }
    if (dropped) warnings.push(`${dropped} of ${table.replace(/_/g, ' ')} were left out, because what they belong to is not there`);
    return warnings;
  }

  private columnList = (columns: string[], alias: string) => columns.map((c) => `${alias}."${c}"`).join(', ');

  private async insert(
    tx: pg.PoolClient, table: string, spec: CopyTable, pk: string[], columns: string[], copy: Copy, fresh: Map<string, Row>, made: Set<string>, report: RowsReport,
  ): Promise<Map<string, Known>> {
    const out = new Map<string, Known>();
    if (table === 'projects') return out;
    if (table === 'history') return this.insertHistory(tx, columns, fresh);
    const names = columns.map((c) => `"${c}"`).join(', ');
    const file = spec.file ? `, "${spec.file.column}"` : '';
    const add = async (rows: Row[]) =>
      (await tx.query(
        `INSERT INTO ${table} AS t (${names}${file}) SELECT ${this.columnList(columns, 'r')}${spec.file ? `, ''::bytea` : ''}
         FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb) r ON CONFLICT DO NOTHING
         RETURNING (SELECT to_jsonb(x) FROM (SELECT ${this.columnList(columns, 't')}) x) AS row`,
        [JSON.stringify(rows)],
      )).rows.map((r) => r.row as Row);

    const sources = new Map([...fresh].map(([source, row]) => [rowKey(row, pk), source]));
    const take = (row: Row) => {
      const source = sources.get(rowKey(row, pk))!;
      out.set(source, { source_key: source, row_key: rowKey(row, pk), snapshot: row });
      made.add(source);
      report.created++;
    };
    const all = await attempt(tx, () => add([...fresh.values()]));
    if (Array.isArray(all)) all.forEach(take);
    else {
      // One of them doesn't fit, so find out which.
      for (const [source, row] of fresh) {
        const one = await attempt(tx, () => add([row]));
        if (Array.isArray(one)) one.forEach(take);
        else {
          fresh.delete(source);
          report.warnings.push(`${label(copy.key, table, spec, row)} was left out: ${one.message}`);
        }
      }
    }
    const left = [...fresh].filter(([source]) => !out.has(source));
    if (!left.length) return out;

    if (pk.length === 1 && pk[0] === 'id') {
      const { rows: elsewhere } = await tx.query(`SELECT 1 FROM ${table} t WHERE t.id = ANY($1::uuid[]) AND NOT ${inProject(table, 't', 2)} LIMIT 1`, [left.map(([, r]) => r.id), copy.project_id]);
      if (elsewhere[0]) throw new ConflictException(ELSEWHERE);
    } else {
      // A link that is here already, such as one a trigger made.
      const now = await this.current(tx, table, spec, pk, columns, copy, left.map(([, r]) => rowKey(r, pk)));
      for (const [source, row] of left) if (now.has(rowKey(row, pk))) out.set(source, { source_key: source, row_key: rowKey(row, pk), snapshot: now.get(rowKey(row, pk))! });
      return out;
    }

    for (const [source, row] of left) {
      if (spec.name) {
        const { rows } = await tx.query(`SELECT id FROM ${table} WHERE project_id = $1 AND lower(btrim(${spec.name})) = lower(btrim($2))`, [copy.project_id, row[spec.name]]);
        // Comparing with what came keeps every field that is different here.
        if (rows[0]) out.set(source, { source_key: source, row_key: rows[0].id, snapshot: row });
        else report.warnings.push(`${label(copy.key, table, spec, row)} was left out, because something else there takes its place`);
        continue;
      }
      if (spec.number) {
        const was = label(copy.key, table, spec, row);
        const number = await this.nextNumber(tx, table, spec, copy, row);
        const one = await attempt(tx, () => add([{ ...row, number }]));
        if (Array.isArray(one) && one[0]) {
          take(one[0]);
          report.renumbered.push(`${was} is ${label(copy.key, table, spec, one[0])} there`);
          continue;
        }
      }
      report.warnings.push(`${label(copy.key, table, spec, row)} was left out, because something else there takes its place`);
    }
    return out;
  }

  private async nextNumber(tx: Queryable, table: string, spec: CopyTable, copy: Copy, row: Row): Promise<number> {
    const kind = table === 'plan_records' ? ' AND kind = $2' : '';
    const { rows } = await tx.query(
      `SELECT GREATEST(COALESCE(max(t.number), 0) + 1, ${spec.number!.next ? `(SELECT ${spec.number!.next} FROM projects WHERE id = $1)` : '1'}) AS n FROM ${table} t WHERE t.project_id = $1${kind}`,
      kind ? [copy.project_id, row.kind] : [copy.project_id],
    );
    return rows[0].n as number;
  }

  /** Old changes keep their dates, and nobody is told about them again. */
  private async insertHistory(tx: Queryable, columns: string[], fresh: Map<string, Row>): Promise<Map<string, Known>> {
    const cols = columns.filter((c) => c !== 'id');
    const { rows } = await tx.query(
      `INSERT INTO history (${cols.map((c) => `"${c}"`).join(', ')}) SELECT ${this.columnList(cols, 'r')}
       FROM jsonb_populate_recordset(NULL::history, $1::jsonb) r ORDER BY r.id RETURNING id`,
      [JSON.stringify([...fresh.values()])],
    );
    await tx.query('DELETE FROM notification_queue WHERE history_id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
    return new Map([...fresh.keys()].map((s) => [s, { source_key: s, row_key: s, snapshot: null }]));
  }

  /** The rows as they are now, by key; only this project's. */
  private async current(tx: Queryable, table: string, spec: CopyTable, pk: string[], columns: string[], copy: Copy, keys: string[]) {
    const all = [...new Set([...pk, ...columns, ...(spec.number ? ['number'] : [])])];
    const scope = table === 'projects' ? 't.id = $2' : inProject(table, 't', 2);
    const { rows } = await tx.query(
      `SELECT to_jsonb(x) AS row FROM (SELECT ${this.columnList(all, 't')} FROM ${table} t WHERE ${keySql(pk)} = ANY($1) AND ${scope}) x`,
      [keys, copy.project_id],
    );
    return new Map(rows.map((r) => [rowKey(r.row, pk), r.row as Row]));
  }

  private async update(tx: pg.PoolClient, table: string, pk: string[], key: string, set: Row, columns: string[]): Promise<Row | null> {
    const cols = Object.keys(set);
    const after = await attempt(tx, async () =>
      (await tx.query(
        `UPDATE ${table} t SET ${cols.map((c) => `"${c}" = r."${c}"`).join(', ')} FROM jsonb_populate_record(NULL::${table}, $1::jsonb) r
         WHERE ${keySql(pk)} = $2 RETURNING (SELECT to_jsonb(x) FROM (SELECT ${this.columnList(columns, 't')}) x) AS row`,
        [JSON.stringify(set), key],
      )).rows[0]?.row as Row | undefined);
    return after instanceof Error ? null : (after ?? null);
  }

  async file(ctx: RequestContext, key: string, run: number, table: string, id: string, data: Buffer) {
    const file = Object.hasOwn(COPY, table) ? COPY[table].file : undefined;
    if (!file) throw new BadRequestException(`${table} has no files`);
    await this.db.tx(async (tx) => {
      const copy = await this.copy(tx, ctx, key, run);
      const { rowCount } = await tx.query(
        `UPDATE ${table} t SET ${file.column} = $3 FROM project_copy_rows r
         WHERE r.project_id = $1 AND r.table_name = $4 AND r.source_key = $2 AND t.id = r.row_key::uuid AND COALESCE(octet_length(t.${file.column}), 0) = 0`,
        [copy.project_id, id, data, table],
      );
      if (!rowCount) throw new NotFoundException('that file is not waiting for its bytes');
    });
    return { ok: true };
  }

  /** Takes away what was taken away there, and writes it all down. */
  async finish(ctx: RequestContext, key: string, run: number) {
    const shapes = await this.shape();
    const out = await this.db.tx(async (tx) => {
      await tx.query("SET LOCAL timezone = 'UTC'");
      const copy = await this.copy(tx, ctx, key, run);
      let removed = 0;
      for (const [table, spec] of Object.entries(COPY).filter(([, s]) => s.prune).reverse()) {
        const { rows: gone } = await tx.query<Known>(
          'SELECT source_key, row_key, snapshot FROM project_copy_rows WHERE project_id = $1 AND table_name = $2 AND run < $3', [copy.project_id, table, run],
        );
        if (!gone.length) continue;
        const pk = keyOf(table);
        const columns = [...shapes.get(table)!.columns.keys()].filter((c) => c !== spec.file?.column);
        const now = await this.current(tx, table, spec, pk, columns, copy, gone.map((g) => g.row_key));
        const untouched = gone.filter((g) => {
          const row = now.get(g.row_key);
          return row && Object.entries(g.snapshot ?? {}).every(([c, v]) => same(row[c], v));
        });
        const { rowCount } = await tx.query(`DELETE FROM ${table} t WHERE ${keySql(pk)} = ANY($1) AND ${inProject(table, 't', 2)}`, [untouched.map((g) => g.row_key), copy.project_id]);
        removed += rowCount ?? 0;
        await tx.query('DELETE FROM project_copy_rows WHERE project_id = $1 AND table_name = $2 AND source_key = ANY($3)', [copy.project_id, table, gone.map((g) => g.source_key)]);
      }
      await tx.query(
        `UPDATE project_copies SET finished_at = now(), history_to = GREATEST(history_to,
           (SELECT COALESCE(max(source_key::bigint), 0) FROM project_copy_rows WHERE project_id = $1 AND table_name = 'history')) WHERE project_id = $1`,
        [copy.project_id],
      );
      // Later copies start after the newest one, so these needn't be remembered.
      await tx.query(`DELETE FROM project_copy_rows WHERE project_id = $1 AND table_name = 'history'`, [copy.project_id]);
      return { copy, removed };
    });
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'project.copied', target: out.copy.key, details: { run, removed: out.removed } });
    this.events.publish({
      type: 'import.completed', workspaceId: ctx.workspaceId, projectKey: out.copy.key, ref: out.copy.key,
      entityId: ctx.workspaceId, actor: ctx.actor, data: { source: 'trace' },
    });
    return { removed: out.removed };
  }
}

const keyOfRow = (table: string) => (table === 'projects' ? ['id'] : (COPY[table].key ?? []));

/** A row's key as one text, the way `rowKey` writes it. */
const keySql = (pk: string[]) => pk.map((c) => `COALESCE(t."${c}"::text, '')`).join(` || '|' || `);

/** Runs one step that may be refused, and carries on with the rest when it is. */
async function attempt<T>(tx: pg.PoolClient, fn: () => Promise<T>): Promise<T | Error> {
  await tx.query('SAVEPOINT step');
  try {
    const out = await fn();
    await tx.query('RELEASE SAVEPOINT step');
    return out;
  } catch (err) {
    await tx.query('ROLLBACK TO SAVEPOINT step');
    // Only what the database says about the row itself: a check, a duplicate, a missing or unreadable value.
    if (!/^2[23]/.test((err as { code?: string }).code ?? '')) throw err;
    return err as Error;
  }
}

/** What to call a row when telling a person about it, with the fields it is about. */
function label(key: string, table: string, spec: CopyTable, row: Row, fields: string[] = []): string {
  const name = spec.number && table !== 'plan_records' && table !== 'plan_baselines'
    ? `${key}-${spec.number.ref}${row.number}`
    : String(row.name ?? row.title ?? '').slice(0, 80) || table.replace(/_/g, ' ');
  return fields.length ? `${name} (${fields.map((f) => f.replace(/_id$/, '').replace(/_/g, ' ')).join(', ')})` : name;
}
