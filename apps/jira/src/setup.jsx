import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, ButtonGroup, CodeBlock, Heading, Link, List, ListItem, SectionMessage, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const GUIDE = 'https://github.com/hiroksarker/trace/blob/main/apps/jira/README.md';

/** Apps, Trace for Jira: what it does, and the code that connects it to Trace. */
function Setup() {
  const [now, setNow] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = (what) => {
    setBusy(true);
    setError('');
    return invoke(what).then(setNow, (e) => setError(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => {
    run('state');
  }, []);
  return (
    <Stack space="space.200">
      <Text>Trace is an open-source tool for planning and testing software, which you run yourself. Tag a test case with a ticket in Trace, and this app lists it on the ticket here, with its latest result.</Text>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {now && !now.connected && <SectionMessage appearance="information"><Text>Not connected to Trace yet.</Text></SectionMessage>}
      {now?.connected && (
        <SectionMessage appearance={now.heard ? 'success' : 'information'}>
          <Text>{now.heard ? `Connected. Last heard from Trace ${new Date(now.heard).toLocaleString()}.` : 'Waiting for Trace. Paste the code there to finish.'}</Text>
        </SectionMessage>
      )}
      <Heading as="h3">Connect Trace</Heading>
      <List type="ordered">
        <ListItem>Press the button below to make a connection code.</ListItem>
        <ListItem>In Trace, open Test Management, Send to Jira, and paste it under Trace app in Jira.</ListItem>
        <ListItem>Turn on Test cases on the ticket, and save.</ListItem>
      </List>
      {now?.code && (
        <>
          <SectionMessage appearance="warning"><Text>Copy the code now. It is not shown again, and whoever has it can change the lists of test cases on your tickets.</Text></SectionMessage>
          <CodeBlock text={now.code} shouldWrapLongLines />
        </>
      )}
      <ButtonGroup>
        <Button appearance="primary" isDisabled={busy || !now} onClick={() => run('connect')}>{now?.connected ? 'Make a new code' : 'Make a connection code'}</Button>
        {now?.connected && <Button isDisabled={busy} onClick={() => run('disconnect')}>Disconnect</Button>}
      </ButtonGroup>
      {now?.connected && <Text>A new code ends the old one. Lists that are already on tickets stay.</Text>}
      <Link href={GUIDE} openNewTab>Read the guide</Link>
    </Stack>
  );
}

ForgeReconciler.render(<Setup />);
