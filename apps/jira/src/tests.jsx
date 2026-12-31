import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Inline, Link, Lozenge, SectionMessage, Stack, Text, useProductContext } from '@forge/react';
import { requestJira } from '@forge/bridge';
import { PROPERTY, readList } from './server/list';

const LOOK = {
  passed: ['Passed', 'success'], failed: ['Failed', 'removed'], blocked: ['Blocked', 'moved'], skipped: ['Skipped', 'default'], untested: ['Not run', 'default'],
};

/** The test cases tagged with this ticket in Trace, and how each did last. */
function Tests() {
  const issue = useProductContext()?.extension?.issue?.key;
  const [tests, setTests] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!issue) return;
    requestJira(`/rest/api/3/issue/${encodeURIComponent(issue)}/properties/${PROPERTY}`)
      .then(async (res) => {
        if (res.status === 404) return setTests({ total: 0 });
        if (!res.ok) throw new Error(`Jira answered ${res.status}`);
        // Anyone who may edit the ticket can write the property, so it is checked again here.
        setTests(readList((await res.json()).value) ?? { total: 0 });
      })
      .catch((e) => setError(e.message));
  }, [issue]);

  if (error) return <SectionMessage appearance="error"><Text>Couldn’t read the test cases: {error}</Text></SectionMessage>;
  if (!tests) return <Text>Loading…</Text>;
  if (!tests.total) return <Text>No test case in Trace is tagged with this ticket.</Text>;
  const more = tests.total - tests.tests.length;
  return (
    <Stack space="space.150">
      <Text>{`${tests.counts.passed} of ${tests.total} passed`}</Text>
      {tests.tests.map((t) => {
        const [label, look] = LOOK[t.status] ?? LOOK.untested;
        return (
          <Box key={t.ref}>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={look}>{label}</Lozenge>
              <Text>{t.run ? `${t.ref} · ${t.run}` : t.ref}</Text>
            </Inline>
            <Text>{t.title}</Text>
          </Box>
        );
      })}
      {more > 0 && <Text>{`and ${more} more`}</Text>}
      {tests.url && <Link href={tests.url} openNewTab>Open in Trace</Link>}
    </Stack>
  );
}

ForgeReconciler.render(<Tests />);
