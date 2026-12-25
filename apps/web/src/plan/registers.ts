import { tr } from '../i18n';
import type { PlanRecord, RecordKind } from '../api';

/** How each register is shown: its words, its columns' source and the fields of its form. */

type Choice = [value: string, label: string];
export interface Field {
  name: string;
  label: string;
  type: 'text' | 'long' | 'choice' | 'score' | 'number';
  options?: Choice[];
  placeholder?: string;
  /** Only shown to people who manage the plan. */
  money?: boolean;
  /** Shares a row with the next field. */
  half?: boolean;
}

export const PROBABILITY: Choice[] = [['1', tr('1 Rare')], ['2', tr('2 Unlikely')], ['3', tr('3 Possible')], ['4', tr('4 Likely')], ['5', tr('5 Almost certain')]];
export const IMPACT: Choice[] = [['1', tr('1 Tiny')], ['2', tr('2 Small')], ['3', tr('3 Moderate')], ['4', tr('4 Large')], ['5', tr('5 Severe')]];
const SCALE: Choice[] = [['1', tr('1 Very low')], ['2', tr('2 Low')], ['3', tr('3 Medium')], ['4', tr('4 High')], ['5', tr('5 Very high')]];
const ENGAGEMENT: Choice[] = [['resistant', tr('Resistant')], ['unaware', tr('Unaware')], ['neutral', tr('Neutral')], ['supportive', tr('Supportive')], ['leading', tr('Leading')]];
const THREAT: Choice[] = [['avoid', tr('Avoid it')], ['transfer', tr('Transfer it')], ['reduce', tr('Reduce it')], ['accept', tr('Accept it')], ['escalate', tr('Escalate it')]];
const OPPORTUNITY: Choice[] = [['exploit', tr('Make it happen')], ['share', tr('Share it')], ['enhance', tr('Make it likelier')], ['accept', tr('Accept it')], ['escalate', tr('Escalate it')]];

export const strategies = (type: string | number | undefined) => (type === 'opportunity' ? OPPORTUNITY : THREAT);

export interface Register {
  kind: RecordKind;
  name: string;
  one: string;
  about: string;
  statuses: Record<string, string>;
  fields: Field[];
}

export const REGISTERS: Register[] = [
  {
    kind: 'risk', name: tr('Risks'), one: 'risk', about: tr('What could happen, good or bad, and what you will do about it.'),
    statuses: { open: tr('Open'), happened: tr('Happened'), closed: tr('Closed') },
    fields: [
      { name: 'type', label: tr('Kind'), type: 'choice', options: [['threat', tr('Threat')], ['opportunity', tr('Opportunity')]], half: true },
      { name: 'strategy', label: tr('Response'), type: 'choice', half: true },
      { name: 'probability', label: tr('How likely'), type: 'score', options: PROBABILITY, half: true },
      { name: 'impact', label: tr('How much it matters'), type: 'score', options: IMPACT, half: true },
      { name: 'response', label: tr('What you will do'), type: 'long', placeholder: tr('Ask the bank for test cards now, and use a simulator until they arrive') },
      { name: 'trigger', label: tr('The sign that it is happening'), type: 'text', placeholder: tr('No answer a week before testing starts') },
    ],
  },
  {
    kind: 'change', name: tr('Change requests'), one: tr('change request'), about: tr('A change to the agreed plan, and who said yes or no to it.'),
    statuses: { proposed: tr('Waiting'), approved: tr('Approved'), rejected: tr('Rejected'), done: tr('Done') },
    fields: [
      { name: 'reason', label: tr('Why'), type: 'long' },
      { name: 'scopeImpact', label: tr('What it adds or removes'), type: 'long' },
      { name: 'scheduleDays', label: tr('Days it adds'), type: 'number', placeholder: '5', half: true },
      { name: 'costImpact', label: tr('What it costs'), type: 'number', placeholder: '2000', money: true, half: true },
      { name: 'qualityImpact', label: tr('What it does to quality'), type: 'long' },
    ],
  },
  {
    kind: 'stakeholder', name: tr('Stakeholders'), one: 'stakeholder', about: tr('Who cares about the project and what they need. Viewers never see this list.'),
    statuses: { active: tr('Active'), inactive: tr('No longer involved') },
    fields: [
      { name: 'role', label: tr('Part in the project'), type: 'text', placeholder: tr('Sponsor') },
      { name: 'influence', label: tr('Influence'), type: 'score', options: SCALE, half: true },
      { name: 'interest', label: tr('Interest'), type: 'score', options: SCALE, half: true },
      { name: 'engagement', label: tr('Where they stand'), type: 'choice', options: ENGAGEMENT, half: true },
      { name: 'wanted', label: tr('Where you need them'), type: 'choice', options: ENGAGEMENT, half: true },
      { name: 'approach', label: tr('How you will work with them'), type: 'long' },
      { name: 'channel', label: tr('How they hear from you'), type: 'text', placeholder: tr('Sprint review'), half: true },
      { name: 'frequency', label: tr('How often'), type: 'text', placeholder: tr('Every two weeks'), half: true },
    ],
  },
  {
    kind: 'supplier', name: tr('Suppliers'), one: 'supplier', about: tr('What you buy rather than build, and from whom.'),
    statuses: { planned: tr('Planned'), choosing: tr('Choosing'), contracted: tr('Under contract'), finished: tr('Finished') },
    fields: [
      { name: 'buys', label: tr('What you buy'), type: 'text' },
      { name: 'contract', label: tr('Contract'), type: 'choice', half: true, options: [['fixed', tr('Fixed price')], ['time_materials', tr('Time and materials')], ['cost_plus', tr('Cost plus a fee')], ['subscription', tr('Subscription')], ['other', tr('Other')]] },
      { name: 'contact', label: tr('Contact'), type: 'text', half: true },
    ],
  },
  {
    kind: 'decision', name: tr('Decisions'), one: 'decision', about: tr('What was decided and why, so nobody has to ask again.'),
    statuses: { open: tr('Open'), decided: tr('Decided'), replaced: tr('Replaced') },
    fields: [{ name: 'reason', label: tr('Why'), type: 'long' }, { name: 'alternatives', label: tr('What else you looked at'), type: 'long' }],
  },
  {
    kind: 'assumption', name: tr('Assumptions'), one: 'assumption', about: tr('What you take as true without proof, and limits you can’t move.'),
    statuses: { open: tr('Open'), confirmed: tr('Confirmed'), wrong: tr('Turned out wrong') },
    fields: [
      { name: 'type', label: tr('Kind'), type: 'choice', options: [['assumption', tr('Assumption')], ['constraint', tr('Constraint')]] },
      { name: 'ifWrong', label: tr('What happens if it is wrong'), type: 'long' },
    ],
  },
  {
    kind: 'lesson', name: tr('Lessons'), one: 'lesson', about: tr('What went well or badly, and what to do next time.'),
    statuses: { noted: tr('Noted'), applied: tr('Applied') },
    fields: [
      { name: 'type', label: tr('Kind'), type: 'choice', options: [['went_well', tr('Went well')], ['improve', tr('Do better')]] },
      { name: 'recommendation', label: tr('Next time'), type: 'long' },
    ],
  },
];

export const registerOf = (kind: RecordKind) => REGISTERS.find((r) => r.kind === kind)!;

/** What a field's value reads as, such as "Reduce it" for `reduce`. */
export function say(kind: RecordKind, details: PlanRecord['details'], name: string): string {
  const value = details[name];
  if (value === undefined) return '';
  const field = registerOf(kind).fields.find((f) => f.name === name);
  const options = name === 'strategy' ? strategies(details.type) : field?.options;
  return options?.find(([v]) => v === String(value))?.[1] ?? String(value);
}

/** The colour of a cell of the risk map; the same bounds as the server's riskScore. */
export const levelOf = (score: number) => (score >= 15 ? 'high' : score >= 6 ? 'medium' : 'low');

/** What the form sends: numbers as numbers, and null for a field that was emptied. */
export function toDetails(kind: RecordKind, form: Record<string, string>, before: PlanRecord['details'] = {}): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const f of registerOf(kind).fields) {
    const text = (form[f.name] ?? '').trim();
    const value = text === '' ? null : f.type === 'score' || f.type === 'number' ? Number(text) : text;
    if (value !== (before[f.name] ?? null)) out[f.name] = value;
  }
  return out;
}
