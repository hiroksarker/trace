/** A key for a project's name, the way Jira suggests one: the initials of several words, or the start of one. */
export function suggestKey(name: string, taken: string[] = []): string {
  const words = name.normalize('NFD').toUpperCase().replace(/\p{M}/gu, '').split(/[^A-Z0-9]+/).filter(Boolean);
  let key = (words.length > 1 ? words.map((w) => w[0]).join('') : words[0] ?? '').replace(/^[0-9]+/, '').slice(0, words.length > 1 ? 10 : 4);
  if (key.length < 2) key = words.join('').replace(/^[0-9]+/, '').slice(0, 4);
  if (key.length < 2) return '';
  return freeKey(key, taken);
}

/** The key, or the key with the first number that makes it free. */
export function freeKey(key: string, taken: string[]): string {
  for (let n = 2, free = key; ; n++) {
    if (!taken.includes(free)) return free;
    free = key.slice(0, 10 - String(n).length) + n;
  }
}
