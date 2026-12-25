import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { RequestContext } from '../common/context.js';
import { DbService, type Queryable } from '../db/db.service.js';
import { EventsService } from '../events/events.service.js';
import { issueTypeFor } from '../issue-types/issue-types.service.js';
import { projectByKey, type ProjectRow } from '../projects/projects.service.js';
import { PRIORITIES } from '../work-items/work-items.dto.js';
import {
  applies, arrange, FORM_BUILT_INS, type FormBuiltIn, type FormField, type FormType, formFor, jiraDefault, type JiraFormField, mapJiraField,
} from './create-form.js';
import { cleanFieldValues, type CustomField, fieldsOf, MAX_FIELDS, MAX_OPTIONS } from './work-rules.service.js';

export interface CreateForms {
  forms: { typeId: string; configured: boolean; fields: FormField[] }[];
  /** The project's custom fields, for the names, kinds and choices of those in the forms. */
  fields: CustomField[];
  /** Whether Jira is connected, so a form can be copied from it. */
  jira: boolean;
}

export interface CopiedForms {
  types: string[];
  /** Jira types with no issue type of the same name here. */
  skippedTypes: string[];
  added: string[];
  updated: string[];
  warnings: string[];
}

/** What the Create window asks for, per issue type; from settings or copied from Jira's create screens. */
@Injectable()
export class CreateFormService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  async get(ctx: RequestContext, key: string): Promise<CreateForms> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const [types, saved, fields, jira] = await Promise.all([
      this.db.query('SELECT id, base, subtask FROM item_types WHERE project_id = $1 ORDER BY position', [project.id]),
      this.db.query('SELECT item_type_id, fields FROM create_forms WHERE project_id = $1', [project.id]),
      fieldsOf(this.db, project.id),
      this.db.query('SELECT 1 FROM jira_settings WHERE workspace_id = $1', [ctx.workspaceId]),
    ]);
    const byType = new Map(saved.rows.map((r) => [r.item_type_id as string, r.fields as FormField[]]));
    return {
      forms: (types.rows as FormType[]).map((t) => ({ typeId: t.id, configured: byType.has(t.id), fields: formFor(t, byType.get(t.id) ?? null, fields) })),
      fields,
      jira: !!jira.rows[0],
    };
  }

  private async save(tx: Queryable, ctx: RequestContext, project: ProjectRow, typeId: string, fields: FormField[]) {
    await tx.query(
      `INSERT INTO create_forms (item_type_id, project_id, fields, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (item_type_id) DO UPDATE SET fields = $3, updated_by = $4, updated_at = now()`,
      [typeId, project.id, JSON.stringify(fields), ctx.actor],
    );
  }

  private async done(ctx: RequestContext, project: ProjectRow, tx: Queryable, details: Record<string, unknown>) {
    await this.audit.record({ workspaceId: ctx.workspaceId, action: 'workflow.changed', target: project.key, details }, tx);
  }

  private changed(ctx: RequestContext, project: ProjectRow) {
    this.events.publish({
      type: 'workflow.changed', workspaceId: ctx.workspaceId, projectKey: project.key, ref: project.key,
      entityId: project.id, actor: ctx.actor, data: { changed: 'create form' },
    });
  }

  /** A field's starting value, checked as the field itself would be; undefined when it has none. */
  private async startsWith(tx: Queryable, project: ProjectRow, id: string, value: unknown): Promise<FormField['default']> {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return undefined;
    if (id === 'priority') {
      if (!(PRIORITIES as readonly unknown[]).includes(value)) throw new BadRequestException(`priority starts as one of ${PRIORITIES.join(', ')}`);
      return value as string;
    }
    if (id in FORM_BUILT_INS) throw new BadRequestException(`${FORM_BUILT_INS[id as FormBuiltIn]} can't have a starting value`);
    return (await cleanFieldValues(tx, project.id, { [id]: value })).values[id] ?? undefined;
  }

  /** Replaces one issue type's form. */
  async set(ctx: RequestContext, key: string, typeName: string, input: FormField[]): Promise<CreateForms> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const type = await issueTypeFor(tx, project.id, typeName);
      const custom = await fieldsOf(tx, project.id);
      const out: FormField[] = [];
      for (const f of input) {
        const own = custom.find((c) => c.id === f.id);
        const ok = own ? !own.item_types.length || own.item_types.includes(type.id) : f.id in FORM_BUILT_INS && applies(f.id as FormBuiltIn, type);
        if (!ok) throw new BadRequestException(`"${f.id}" is not a field of ${type.name} items`);
        if (out.some((o) => o.id === f.id)) throw new BadRequestException(`"${f.id}" is in the form twice`);
        if (f.required && f.place === 'hidden') throw new BadRequestException(`${own?.name ?? FORM_BUILT_INS[f.id as FormBuiltIn]} is required, so the form has to show it`);
        const start = await this.startsWith(tx, project, f.id, f.default);
        out.push({ id: f.id, place: f.place, required: f.required, ...(start !== undefined ? { default: start } : {}) });
      }
      await this.save(tx, ctx, project, type.id, out);
      await this.done(ctx, project, tx, { createForm: type.name });
    });
    this.changed(ctx, project);
    return this.get(ctx, key);
  }

  /** Puts one issue type back on the usual form. */
  async reset(ctx: RequestContext, key: string, typeName: string): Promise<CreateForms> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    await this.db.tx(async (tx) => {
      const type = await issueTypeFor(tx, project.id, typeName);
      await tx.query('DELETE FROM create_forms WHERE item_type_id = $1', [type.id]);
      await this.done(ctx, project, tx, { createForm: type.name, reset: true });
    });
    this.changed(ctx, project);
    return this.get(ctx, key);
  }

  /** The names of the project's issue types, to ask Jira only for screens there is a use for. */
  async typeNames(ctx: RequestContext, key: string): Promise<string[]> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const { rows } = await this.db.query('SELECT name FROM item_types WHERE project_id = $1', [project.id]);
    return rows.map((r) => r.name);
  }

  /**
   * Takes over Jira's create screens: the custom fields they show, with their choices, and per
   * issue type of the same name which fields are asked for, required and filled in. Running it
   * again follows Jira's changes. Values already on items stay, whatever happens to the field.
   */
  async copyFromJira(ctx: RequestContext, key: string, screens: { name: string; fields: JiraFormField[] }[]): Promise<CopiedForms> {
    const project = await projectByKey(this.db, ctx.workspaceId, key);
    const report: CopiedForms = { types: [], skippedTypes: [], added: [], updated: [], warnings: [] };
    await this.db.tx(async (tx) => {
      const { rows: types } = await tx.query('SELECT id, name, base, subtask FROM item_types WHERE project_id = $1 ORDER BY position', [project.id]);
      const matched = screens.flatMap((s) => {
        const type = types.find((t) => t.name.toLowerCase() === s.name.trim().replace(/\s+/g, ' ').toLowerCase());
        if (!type) report.skippedTypes.push(s.name);
        return type ? [{ ...s, type: type as FormType & { name: string } }] : [];
      });
      if (!matched.length) throw new BadRequestException(`none of Jira's issue types has the name of one in ${project.key}`);

      // One custom field per Jira field, whichever screens show it; a type can have choices another lacks.
      const wanted = new Map<string, { name: string; kind: CustomField['kind']; options: string[]; types: string[] }>();
      for (const s of matched) {
        for (const f of s.fields) {
          const m = mapJiraField(f);
          if (m.to === 'nothing' && !m.fixed) report.warnings.push(`${f.name}: Trace has no field of this kind, so the form leaves it out`);
          if (m.to !== 'custom') continue;
          const w = wanted.get(m.externalId) ?? { name: m.name, kind: m.kind, options: [], types: [] };
          w.options = [...new Set([...w.options, ...m.options])].slice(0, MAX_OPTIONS);
          w.types.push(s.type.id);
          wanted.set(m.externalId, w);
        }
      }
      const ids = await this.takeFields(tx, project, wanted, report);

      for (const s of matched) {
        const form: Parameters<typeof arrange>[0] = [];
        const add = (id: string, name: string, required: boolean, start?: FormField['default']) => {
          const had = form.find((x) => x.id === id);
          if (had) had.required ||= required;
          else form.push({ id, name, required, ...(start !== undefined ? { default: start } : {}) });
        };
        // The status isn't on Jira's list, though its window shows it.
        add('status', 'Status', false);
        for (const f of s.fields) {
          const m = mapJiraField(f);
          const id = m.to === 'built-in' ? (applies(m.id, s.type) ? m.id : null) : m.to === 'custom' ? ids.get(m.externalId) : null;
          if (!id) continue;
          const start = f.hasDefaultValue && (id === 'priority' || !(id in FORM_BUILT_INS)) ? jiraDefault(id, f.defaultValue) : undefined;
          add(id, m.to === 'custom' ? m.name : id, !!f.required, await this.startsWith(tx, project, id, start).catch(() => undefined));
        }
        const arranged = arrange(form);
        // What Jira's screen doesn't show stays off this one too; settings can bring it back.
        const rest = (Object.keys(FORM_BUILT_INS) as FormBuiltIn[]).filter((id) => applies(id, s.type) && !arranged.some((f) => f.id === id));
        await this.save(tx, ctx, project, s.type.id, [
          ...arranged, ...rest.map((id): FormField => ({ id, place: id === 'severity' ? 'more' : 'hidden', required: false })),
        ]);
        report.types.push(s.type.name);
      }
      report.warnings = [...new Set(report.warnings)];
      await this.done(ctx, project, tx, { createForm: report.types, from: 'jira', fieldsAdded: report.added });
    });
    this.changed(ctx, project);
    return report;
  }

  /** Adds or brings up to date the custom fields behind Jira's, and returns their ids by Jira field. */
  private async takeFields(
    tx: Queryable, project: ProjectRow, wanted: Map<string, { name: string; kind: CustomField['kind']; options: string[]; types: string[] }>, report: CopiedForms,
  ) {
    const { rows: have } = await tx.query('SELECT id, name, kind, options, item_types, external_id, position FROM custom_fields WHERE project_id = $1', [project.id]);
    const ids = new Map<string, string>();
    let position = Math.max(-1, ...have.map((h) => h.position));
    let total = have.length;
    for (const [externalId, w] of wanted) {
      const old = have.find((h) => h.external_id === externalId)
        ?? have.find((h) => !h.external_id && h.name.toLowerCase() === w.name.toLowerCase());
      if (!old) {
        // Two Jira fields can share a name; Trace's can't.
        const taken = (n: string) => have.some((h) => h.name.toLowerCase() === n.toLowerCase());
        let name = w.name;
        for (let n = 2; taken(name); n++) name = `${w.name.slice(0, 55)} (${n})`;
        if (++total > MAX_FIELDS) throw new BadRequestException(`Jira's forms have more fields than a project can hold (${MAX_FIELDS})`);
        const { rows } = await tx.query(
          `INSERT INTO custom_fields (project_id, name, kind, options, item_types, position, external_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [project.id, name, w.kind, w.options, w.types, ++position, externalId],
        );
        have.push({ id: rows[0].id, name, kind: w.kind, options: w.options, item_types: w.types, external_id: externalId, position });
        ids.set(externalId, rows[0].id);
        report.added.push(name);
        continue;
      }
      ids.set(externalId, old.id);
      const { rows: used } = await tx.query(
        `SELECT DISTINCT v FROM work_items w CROSS JOIN LATERAL jsonb_array_elements_text(
           CASE WHEN jsonb_typeof(w.fields -> $2) = 'array' THEN w.fields -> $2 ELSE jsonb_build_array(w.fields -> $2) END) v
         WHERE w.project_id = $1 AND w.fields ? $2 LIMIT 500`,
        [project.id, old.id],
      );
      const kind = old.kind === w.kind || !used.length ? w.kind : old.kind;
      if (kind !== w.kind) report.warnings.push(`${old.name}: kept as it is, because tickets already hold values of another kind`);
      const lists = kind === 'select' || kind === 'multi';
      const values = lists ? used.map((u) => u.v as string) : [];
      const options = lists && w.options.length ? [...new Set([...w.options, ...values])].slice(0, MAX_OPTIONS) : lists ? old.options : [];
      const itemTypes = old.item_types.length ? [...new Set([...old.item_types, ...w.types])] : [];
      const same = kind === old.kind && options.join('\n') === old.options.join('\n') && itemTypes.length === old.item_types.length;
      await tx.query('UPDATE custom_fields SET kind = $2, options = $3, item_types = $4, external_id = $5 WHERE id = $1', [old.id, kind, options, itemTypes, externalId]);
      if (!same) report.updated.push(old.name);
    }
    return ids;
  }
}
