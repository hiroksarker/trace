import { type BrowserAction, readAction } from '../browser/steps.js';

const PAIRS: [string, string][] = [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’']];

/**
 * A step's words with one button or field called by its new name. Only names of things to click or fill change:
 * typing "Email" into "Email" keeps what is typed. Null when the step doesn't name it that way.
 */
export function renameTarget(action: string, was: string, found: string): string | null {
  const quote = PAIRS.find(([open, close]) => !found.includes(open) && !found.includes(close));
  if (!quote) return null;
  let text = action;
  let changed = false;
  for (const [open, close] of PAIRS) {
    const old = open + was + close;
    for (let i = text.indexOf(old); i >= 0; ) {
      const next = `${text.slice(0, i)}${quote[0]}${found}${quote[1]}${text.slice(i + old.length)}`;
      if (onlyRenames(text, next, was, found)) {
        text = next;
        changed = true;
        i = text.indexOf(old, i + found.length + 2);
      } else i = text.indexOf(old, i + 1);
    }
  }
  return changed ? text : null;
}

const CLEANUP = /^(?:clean\s?up|always)\s*:\s*/i;

function onlyRenames(before: string, after: string, was: string, found: string): boolean {
  const a = readAction(before.replace(CLEANUP, ''));
  const b = readAction(after.replace(CLEANUP, ''));
  if (!a.ok || !b.ok || a.actions.length !== b.actions.length) return false;
  const differ = a.actions.flatMap((x, i) => (JSON.stringify(x) === JSON.stringify(b.actions[i]) ? [] : [[x, b.actions[i]] as [BrowserAction, BrowserAction]]));
  return (
    differ.length === 1 && 'target' in differ[0][0] && 'target' in differ[0][1] && differ[0][0].target === was && differ[0][1].target === found &&
    JSON.stringify({ ...differ[0][0], target: '' }) === JSON.stringify({ ...differ[0][1], target: '' })
  );
}
