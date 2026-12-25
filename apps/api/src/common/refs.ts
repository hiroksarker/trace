import { BadRequestException } from '@nestjs/common';

export type RefKind = 'item' | 'case' | 'run' | 'plan';

const PATTERNS: Record<RefKind, RegExp> = {
  item: /^([A-Z][A-Z0-9]{1,9})-(\d+)$/,
  case: /^([A-Z][A-Z0-9]{1,9})-TC-(\d+)$/,
  run: /^([A-Z][A-Z0-9]{1,9})-RUN-(\d+)$/,
  plan: /^([A-Z][A-Z0-9]{1,9})-PLAN-(\d+)$/,
};

const PREFIX: Record<RefKind, string> = { item: '', case: 'TC-', run: 'RUN-', plan: 'PLAN-' };

/** Splits a human id such as `WEB-12`, `WEB-TC-4` or `WEB-RUN-2` into project key and number. */
export function parseRef(kind: RefKind, ref: string): { key: string; number: number } {
  const m = PATTERNS[kind].exec(ref.toUpperCase());
  if (!m) throw new BadRequestException(`"${ref}" is not a valid ${kind} id`);
  return { key: m[1], number: Number(m[2]) };
}

export function formatRef(kind: RefKind, key: string, number: number): string {
  return `${key}-${PREFIX[kind]}${number}`;
}
