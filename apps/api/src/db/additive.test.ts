import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { majorChanges, majorReason } from './additive.js';
import { migrationsDir } from './migrate.js';

test('adding to the database is a small change', () => {
  for (const sql of [
    'CREATE TABLE notes (id uuid PRIMARY KEY, body text NOT NULL);',
    'ALTER TABLE projects ADD COLUMN colour text;',
    "ALTER TABLE projects ADD COLUMN colour text NOT NULL DEFAULT 'blue', ADD COLUMN size numeric(6, 1);",
    'CREATE INDEX notes_body_idx ON notes (body);',
    "ALTER TABLE runs DROP CONSTRAINT runs_kind_check; ALTER TABLE runs ADD CHECK (kind IN ('a', 'b', 'c'));",
    "-- rename it later, and drop column x\nINSERT INTO notes (body) VALUES ('please drop table x; rename');",
    'CREATE OR REPLACE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DROP TABLE IF EXISTS scratch; RETURN NEW; END $$;',
  ]) {
    assert.deepEqual(majorChanges(sql), [], sql);
  }
});

test('taking away, renaming or refusing is a major change', () => {
  for (const sql of [
    'DROP TABLE notes;',
    'ALTER TABLE projects DROP COLUMN colour;',
    'ALTER TABLE projects RENAME COLUMN colour TO shade;',
    'ALTER TABLE projects ALTER COLUMN colour TYPE int USING 0;',
    'ALTER TABLE projects ALTER COLUMN colour SET DATA TYPE int;',
    'ALTER TABLE projects ALTER COLUMN colour SET NOT NULL;',
    'ALTER TABLE projects ADD COLUMN a text NOT NULL, ADD COLUMN b text DEFAULT 1;',
    'TRUNCATE notes;',
  ]) {
    assert.equal(majorChanges(sql).length, 1, sql);
  }
  assert.equal(majorReason('-- Moves notes.\n-- major: the old notes table is replaced\nDROP TABLE notes;'), 'the old notes table is replaced');
  assert.equal(majorReason('-- a major: rewrite\nSELECT 1;'), null);
});

/** Numbered files came first. A time never clashes, so two people can each add one without knowing. */
const LAST_NUMBERED = '0062_sprint_reports.sql';

test('every new migration is named by its time, and says so when it is a major change', () => {
  const files = readdirSync(migrationsDir()).filter((f) => f.endsWith('.sql')).sort();
  const fresh = files.slice(files.indexOf(LAST_NUMBERED) + 1);
  assert.ok(fresh.length);
  for (const file of files.filter((f) => f <= LAST_NUMBERED)) assert.match(file, /^\d{4}_/);
  for (const file of fresh) {
    assert.match(file, /^20\d{12}_[a-z0-9_]+\.sql$/, `${file}: name it with scripts/new-migration.sh`);
    const sql = readFileSync(join(migrationsDir(), file), 'utf8');
    const why = majorChanges(sql);
    if (!majorReason(sql)) assert.deepEqual(why, [], `${file} is a major change. Add to the database instead (docs/ENGINE.md), or start it with "-- major: why".`);
  }
});
