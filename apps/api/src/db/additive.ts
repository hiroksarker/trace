/**
 * What makes a migration a major change: something the version before it still uses goes away, changes, or
 * starts to refuse what that version writes. Without any, the old version runs on the new tables, so an
 * update can change the database while Trace is in use and go back without losing anything.
 */
const MAJOR: [RegExp, string][] = [
  [/\bDROP\s+(TABLE|VIEW|MATERIALIZED\s+VIEW|TYPE|FUNCTION)\b/i, 'drops something the version before may use'],
  [/\bDROP\s+COLUMN\b/i, 'drops a column'],
  [/\bRENAME\b/i, 'renames something'],
  [/\bALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i, "changes a column's type"],
  [/\bSET\s+NOT\s+NULL\b/i, 'makes an existing column required'],
  [/\bTRUNCATE\b/i, 'empties a table'],
];

/** The reason a migration gives for being a major change, from its `-- major: ...` line. */
export const majorReason = (sql: string): string | null => /^--\s*major:\s*(\S.*)$/im.exec(sql)?.[1] ?? null;

/** Everything in a migration that makes it a major change. */
export function majorChanges(sql: string): string[] {
  const code = sql
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // A function's body and quoted text aren't changes to the tables.
    .replace(/(\$\w*\$)[\s\S]*?\1/g, "''")
    .replace(/'(?:[^']|'')*'/g, "''");
  const found = new Set<string>();
  for (const statement of code.split(';')) {
    for (const [pattern, what] of MAJOR) if (pattern.test(statement)) found.add(what);
    // One statement can add several columns, each up to a comma outside brackets.
    for (const column of statement.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '()').split(',')) {
      if (/\bADD\s+COLUMN\b/i.test(column) && /\bNOT\s+NULL\b/i.test(column) && !/\b(DEFAULT|GENERATED)\b/i.test(column)) {
        found.add('adds a required column without a default');
      }
    }
  }
  return [...found];
}
