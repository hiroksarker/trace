import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsObject,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
  Matches,
} from 'class-validator';

/** A calendar day, such as 2027-03-31. */
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const MAX_LABELS = 20;

/** Trims labels, drops blanks and duplicates (case-insensitive), keeps the first spelling. */
export function cleanLabels(labels: string[] | undefined): string[] | undefined {
  if (!labels) return undefined;
  const seen = new Set<string>();
  return labels.map((l) => l.trim().replace(/\s+/g, '-')).filter((l) => l && !seen.has(l.toLowerCase()) && seen.add(l.toLowerCase())).slice(0, MAX_LABELS);
}

export const ITEM_TYPES = ['epic', 'story', 'task', 'bug'] as const;
export const STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done'] as const;
export const PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export const SEVERITIES = ['minor', 'major', 'critical'] as const;

export class CreateWorkItemDto {
  /** The built-in type. Leave out when `issueType` is given. */
  @ValidateIf((o) => !o.issueType || o.type !== undefined) @IsIn(ITEM_TYPES) type!: (typeof ITEM_TYPES)[number];
  /** The project's own issue type, by name or id, such as "QA Subtask"; it sets `type` too. */
  @IsOptional() @IsString() @Length(1, 60) issueType?: string;
  @IsString() @Length(1, 300) title!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  /** The project's own status, by name or id, such as "Ready for QA"; it sets `status` too. */
  @IsOptional() @IsString() @Length(1, 60) state?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: (typeof PRIORITIES)[number];
  @IsOptional() @IsIn(SEVERITIES) severity?: (typeof SEVERITIES)[number];
  /** Parent work item, such as the story a bug or task belongs to: `WEB-12`. */
  @IsOptional() @IsString() parentRef?: string;
  @IsOptional() @IsUUID() sprintId?: string;
  @IsOptional() @IsUUID() releaseId?: string;
  /** Roadmap dates; an epic without them takes its span from its sprints and release. */
  @IsOptional() @Matches(DAY, { message: 'startDate must be a day, such as 2027-03-31' }) startDate?: string;
  @IsOptional() @Matches(DAY, { message: 'dueDate must be a day, such as 2027-03-31' }) dueDate?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  /** Who raised it; the caller when not given. */
  @IsOptional() @IsUUID() reporterId?: string;
  /** Who tests it. */
  @IsOptional() @IsUUID() qaAssigneeId?: string;
  /** The team's size for the item, such as 0.5, 1, 2, 3, 5 or 8. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(999) storyPoints?: number;
  /** Original estimate, such as "2h 30m" (a day is 8 hours). */
  @IsOptional() @IsString() @Length(1, 40) estimate?: string;
  /** Acceptance criteria, one sentence each. */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) criteria?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LABELS) @IsString({ each: true }) @Length(1, 100, { each: true }) labels?: string[];
  /** The project's components, by name or id. With no assignee, the first one with a lead gets the item. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(1, 80, { each: true }) components?: string[];
  /** Custom field values by field name or id. */
  @IsOptional() @IsObject() fields?: Record<string, string | number | string[] | null>;
}

export class UpdateWorkItemDto {
  /** The project's own issue type, by name or id, such as "QA Subtask"; it sets `type` too. */
  @IsOptional() @IsString() @Length(1, 60) issueType?: string;
  @IsOptional() @IsString() @Length(1, 300) title?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  /** The project's own status, by name or id, such as "Ready for QA"; it sets `status` too. */
  @IsOptional() @IsString() @Length(1, 60) state?: string;
  @IsOptional() @IsIn(PRIORITIES) priority?: (typeof PRIORITIES)[number];
  @IsOptional() @IsIn(SEVERITIES) severity?: (typeof SEVERITIES)[number];
  // `null` clears these links.
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() sprintId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() releaseId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() assigneeId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() reporterId?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() qaAssigneeId?: string | null;
  /** The item to put it under, such as the epic `WEB-3`; null takes it out. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Length(3, 30) parentRef?: string | null;
  /** Original estimate, such as "2h 30m" (a day is 8 hours); null clears it. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 40) estimate?: string | null;
  /** The team's size for the item; null clears it. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(999) storyPoints?: number | null;
  /** Roadmap dates, such as 2027-03-31; null clears. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'startDate must be a day, such as 2027-03-31' }) startDate?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'dueDate must be a day, such as 2027-03-31' }) dueDate?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_LABELS) @IsString({ each: true }) @Length(1, 100, { each: true }) labels?: string[];
  /** The project's components, by name or id; replaces the item's components. */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @Length(1, 80, { each: true }) components?: string[];
  /** Why a finished item finished, one of the project's resolutions, such as "Won't Fix"; null clears. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @Length(1, 60) resolution?: string | null;
  /** Custom field values by field name or id; null or '' clears one. */
  @IsOptional() @IsObject() fields?: Record<string, string | number | string[] | null>;
  /** Why the item moves, kept in its history; some statuses ask for one. */
  @IsOptional() @IsString() @Length(1, 2000) note?: string;
}

export class AddCriterionDto {
  @IsString() @Length(1, 1000) text!: string;
}

export class LinkCoverageDto {
  /** Test case that covers the criterion: `WEB-TC-4`. */
  @IsString() testCaseRef!: string;
}

export class ListWorkItemsQuery {
  @IsOptional() @IsIn(STATUSES) status?: string;
  /** The project's own status, by name. */
  @IsOptional() @IsString() state?: string;
  /** One of the project's components, by name. */
  @IsOptional() @IsString() component?: string;
  /** One of the project's issue types, by name. */
  @IsOptional() @IsString() issueType?: string;
  /** `false` leaves subtasks out, as the board can. */
  @IsOptional() @IsIn(['true', 'false']) subtasks?: 'true' | 'false';
  @IsOptional() @IsIn(ITEM_TYPES) type?: string;
  @IsOptional() @IsUUID() sprintId?: string;
  @IsOptional() @IsUUID() releaseId?: string;
  @IsOptional() @IsIn(['true', 'false']) claimed?: 'true' | 'false';
  /** `true` gives what the board shows: the running sprint's items (open and recent work without sprints). */
  @IsOptional() @IsIn(['true', 'false']) board?: 'true' | 'false';
  /** With `board`: a kanban board, which shows open work and work done in the last two weeks, whatever the sprint. */
  @IsOptional() @IsIn(['true', 'false']) kanban?: 'true' | 'false';
  /** One page of a long list. Without a limit every match comes back. */
  @IsOptional() @Matches(/^[1-9][0-9]{0,3}$/) limit?: string;
  @IsOptional() @Matches(/^[0-9]{1,6}$/) offset?: string;
}

export class BacklogQuery {
  /** Backlog items per page, up to 500; sprints always come whole. */
  @IsOptional() @Matches(/^[0-9]{1,3}$/) limit?: string;
  @IsOptional() @Matches(/^[0-9]{1,6}$/) offset?: string;
  /** Words in the title or key. */
  @IsOptional() @IsString() @Length(0, 200) text?: string;
  // Jira's quick filters, each a comma list: an item shows when it matches a value of every list given.
  /** Assignees by member id, or "none" for unassigned work. */
  @IsOptional() @Matches(/^(none|[0-9a-f-]{36})(,(none|[0-9a-f-]{36})){0,49}$/) assignee?: string;
  /** Epics by key (PE-12), or "none" for work under no epic. */
  @IsOptional() @Matches(/^(none|[A-Za-z][A-Za-z0-9]*-[0-9]{1,9})(,(none|[A-Za-z][A-Za-z0-9]*-[0-9]{1,9})){0,49}$/) epic?: string;
  /** Issue types by name, as shown (Story, Bug, QA Subtask). */
  @IsOptional() @IsString() @Length(0, 1000) type?: string;
  @IsOptional() @IsString() @Length(0, 2000) label?: string;
  /** Versions (releases) by id, or "none". */
  @IsOptional() @Matches(/^(none|[0-9a-f-]{36})(,(none|[0-9a-f-]{36})){0,49}$/) release?: string;
  /** Backlog refinement: "yes" for items ready to plan, "no" for those still needing a size, a description or criteria. */
  @IsOptional() @IsIn(['yes', 'no']) ready?: 'yes' | 'no';
}

export class PickQuery {
  /** Words in the title, or the key such as PAY-12. */
  @IsOptional() @IsString() @Length(0, 200) text?: string;
  /** How many to return, up to 50. */
  @IsOptional() @Matches(/^[0-9]{1,2}$/) limit?: string;
  /** What for: `link` finds any item, and a kind of item finds what it can sit under. Without it, stories, epics and tasks. */
  @IsOptional() @IsIn(['link', 'subtask', ...ITEM_TYPES]) use?: 'link' | 'subtask' | (typeof ITEM_TYPES)[number];
}

export class NextQuery {
  @IsOptional() @IsIn(ITEM_TYPES) type?: (typeof ITEM_TYPES)[number];
}

export class AddLinkDto {
  /** How this item relates to the other, such as "blocks", "is blocked by", "relates to" or "has bug". */
  @IsString() @Length(1, 40) label!: string;
  /** The other item, such as WEB-4; it may be in another project. */
  @IsString() @Length(3, 30) ref!: string;
}
