# Trace for Jira

A small app for Jira Cloud. Tag a test case with a ticket in [Trace](https://github.com/hiroksarker/trace), and the ticket in Jira lists it
under **Trace test cases**, with its latest result and a link back to Trace. Trace is free and open source, and you run it yourself.

**Send to Jira**, the part of Trace that this app needs, comes with the next version of Trace. Until then you can [try the app without Trace](#test-it).

## Connect it

A Jira administrator installs the app, then does this once. In Trace it takes a workspace admin.

1. In Jira, open **Settings > Apps > Trace for Jira** and press **Make a connection code**. It is shown once.
2. In Trace, turn on **Settings > Features > Send to Jira**. Open **Test Management > Send to Jira** and paste the code under **Trace app in Jira**.
3. Turn on **Test cases on the ticket** and save.

Open a ticket that has a tagged test case. The panel is with the ticket's details, on the right. Tickets without one don't show it.

If it doesn't show:

| What you see | What to do |
|---|---|
| "The Trace app in Jira refused the connection" | Someone made a newer code. Make one more and paste it in Trace. Check that the clock of the Trace server is right. |
| The setup page says "Waiting for Trace" | The code has not been pasted in Trace yet, or the Trace server can't reach the internet. |
| "Didn't let the Trace app write on this ticket" | The project keeps the app out. Let the app's user edit its tickets. |

## How it works

Trace sends the list to an address that Atlassian runs for the app, and the app keeps it on the ticket as the issue property `trace-tests`.
Every message is signed (HMAC-SHA256) with the key in the code, together with its time, so nobody else can send one and an old one can't be
used again. Jira never has to reach Trace, which can run on your own computer or behind a firewall. The app sends nothing out of Atlassian, and
neither side needs anyone's API token for this.

Anyone who can see the ticket in Jira can see the titles and results of its test cases.

| It may | Why |
|---|---|
| `read:jira-work` | Read the list on the ticket, as the person looking. Check that whoever makes a code is a Jira administrator. |
| `write:jira-work` | Keep the list on the ticket. It writes nothing else. |
| `storage:app` | Keep the key, and when Trace was last heard from. |

What it keeps, where and for how long is in the [privacy policy](PRIVACY.md).

## Remove it

Press **Disconnect** on the setup page and in Trace, then uninstall the app in Jira. Lists that are already on tickets stay there, hidden,
until someone deletes the property `trace-tests` with Jira's REST API.

## Help

Ask in [GitHub issues](https://github.com/hiroksarker/trace/issues), with made-up data only. Report a security problem
[privately](https://github.com/hiroksarker/trace/security/advisories/new). Trace is looked after by one person, so an answer can take some days.

## Run your own copy

You can also install it as your own private app, with Node 22 and an
[Atlassian API token](https://id.atlassian.com/manage-profile/security/api-tokens) for Atlassian's own command line tool. In this folder:

```sh
npm install
npx @forge/cli login
npx @forge/cli register "Trace"      # puts your app's id in manifest.yml, in place of ours; keep it
npx @forge/cli deploy -e production
npx @forge/cli install -e production --product Jira --site your-team.atlassian.net
```

After an update of Trace that changes this folder, run the deploy line again.

## Test it

`npm install && npm test` draws the panel as Forge does and checks the receiving side, with Jira and Forge's storage played by the test.

To try the installed app without Trace, make a connection code and run `node try.mjs <code> WEB-7`. It puts a made-up list on that ticket.
