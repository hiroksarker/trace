import { BadRequestException } from '@nestjs/common';

/** The registers: what each kind of entry holds, which statuses it goes through and how a risk is scored. No database. */

export const RECORD_KINDS = ['risk', 'change', 'stakeholder', 'supplier', 'decision', 'assumption', 'lesson'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const RECORD_PREFIX: Record<RecordKind, string> = {
  risk: 'R', change: 'CR', stakeholder: 'S', supplier: 'V', decision: 'D', assumption: 'A', lesson: 'L',
};

/** The statuses of each kind; the first is where an entry starts. */
export const RECORD_STATUSES: Record<RecordKind, readonly string[]> = {
  risk: ['open', 'happened', 'closed'],
  // `approved` and `rejected` are only reached by a person's decision.
  change: ['proposed', 'approved', 'rejected', 'done'],
  stakeholder: ['active', 'inactive'],
  supplier: ['planned', 'choosing', 'contracted', 'finished'],
  decision: ['open', 'decided', 'replaced'],
  assumption: ['open', 'confirmed', 'wrong'],
  lesson: ['noted', 'applied'],
};

export const THREAT_RESPONSES = ['avoid', 'transfer', 'reduce', 'accept', 'escalate'] as const;
export const OPPORTUNITY_RESPONSES = ['exploit', 'share', 'enhance', 'accept', 'escalate'] as const;
/** From against to leading; the order is the scale. */
export const ENGAGEMENT = ['resistant', 'unaware', 'neutral', 'supportive', 'leading'] as const;

type Field =
  | { is: 'text'; max: number }
  | { is: 'score' }
  | { is: 'number'; min: number; max: number }
  | { is: 'one'; of: readonly string[] };

const text = (max = 2000): Field => ({ is: 'text', max });
const score: Field = { is: 'score' };
const one = (...of: string[]): Field => ({ is: 'one', of });

export const RECORD_FIELDS: Record<RecordKind, Record<string, Field>> = {
  risk: {
    type: one('threat', 'opportunity'), probability: score, impact: score,
    strategy: one(...new Set([...THREAT_RESPONSES, ...OPPORTUNITY_RESPONSES])), response: text(), trigger: text(500),
  },
  change: {
    reason: text(), scopeImpact: text(), qualityImpact: text(),
    scheduleDays: { is: 'number', min: -3650, max: 3650 }, costImpact: { is: 'number', min: -1e11, max: 1e11 },
  },
  stakeholder: {
    role: text(200), influence: score, interest: score, engagement: one(...ENGAGEMENT), wanted: one(...ENGAGEMENT),
    approach: text(), channel: text(200), frequency: text(100),
  },
  supplier: { buys: text(500), contract: one('fixed', 'time_materials', 'cost_plus', 'subscription', 'other'), contact: text(200) },
  decision: { reason: text(), alternatives: text() },
  assumption: { type: one('assumption', 'constraint'), ifWrong: text() },
  lesson: { type: one('went_well', 'improve'), recommendation: text() },
};

export type Details = Record<string, string | number>;

/** Checks an entry's own fields. Null or '' clears one; an unknown field or value is refused by name. */
export function mergeDetails(kind: RecordKind, before: Details, patch: Record<string, unknown> | undefined): Details {
  const out: Details = { ...before };
  for (const [name, value] of Object.entries(patch ?? {})) {
    const field = Object.hasOwn(RECORD_FIELDS[kind], name) ? RECORD_FIELDS[kind][name] : undefined;
    if (!field) throw new BadRequestException(`a ${kind} has no field "${name}"; use one of: ${Object.keys(RECORD_FIELDS[kind]).join(', ')}`);
    if (value === null || value === '') {
      delete out[name];
      continue;
    }
    if (field.is === 'text') {
      if (typeof value !== 'string' || value.length > field.max) throw new BadRequestException(`${name} must be text of at most ${field.max} characters`);
      if (value.trim()) out[name] = value.trim();
      else delete out[name];
    } else if (field.is === 'one') {
      if (typeof value !== 'string' || !field.of.includes(value)) throw new BadRequestException(`${name} must be one of: ${field.of.join(', ')}`);
      out[name] = value;
    } else {
      const [min, max] = field.is === 'score' ? [1, 5] : [field.min, field.max];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (field.is === 'score' && !Number.isInteger(value))) {
        throw new BadRequestException(`${name} must be a ${field.is === 'score' ? 'whole number' : 'number'} from ${min} to ${max}`);
      }
      out[name] = value;
    }
  }
  if (kind === 'risk' && out.strategy) {
    const allowed: readonly string[] = out.type === 'opportunity' ? OPPORTUNITY_RESPONSES : THREAT_RESPONSES;
    if (!allowed.includes(String(out.strategy))) {
      throw new BadRequestException(`the response to ${out.type === 'opportunity' ? 'an opportunity' : 'a threat'} must be one of: ${allowed.join(', ')}`);
    }
  }
  return out;
}

export type RiskLevel = 'high' | 'medium' | 'low';

/** Probability times impact, out of 25: high from 15, medium from 6. Null until both are scored. */
export function riskScore(d: Details): { score: number; level: RiskLevel } | null {
  if (typeof d.probability !== 'number' || typeof d.impact !== 'number') return null;
  const s = d.probability * d.impact;
  return { score: s, level: s >= 15 ? 'high' : s >= 6 ? 'medium' : 'low' };
}

/** True when a stakeholder supports the project less than it needs. */
export function engagementGap(d: Details): boolean {
  const at = (v: unknown) => ENGAGEMENT.indexOf(v as (typeof ENGAGEMENT)[number]);
  return at(d.engagement) >= 0 && at(d.wanted) >= 0 && at(d.engagement) < at(d.wanted);
}

/** Why a status can't be set by editing, or null when it can. */
export function statusProblem(kind: RecordKind, from: string, to: string): string | null {
  if (!RECORD_STATUSES[kind].includes(to)) return `a ${kind}'s status must be one of: ${RECORD_STATUSES[kind].join(', ')}`;
  if (kind !== 'change' || from === to) return null;
  if (to === 'done') return from === 'approved' ? null : 'only an approved change can be marked done';
  return 'a change request is answered with Approve or Reject, not by editing its status';
}
