# AI help

[Guide index](README.md) · Next: [Search and dashboards](search-and-dashboards.md)

AI in Trace is optional. It writes drafts and explanations. **A person accepts every result, and rules decide every
verdict.** Everything else in Trace works without it.

## Turn it on

A workspace admin adds the team's own Claude API key: open **Apps**, then **Claude** (or **AI test drafts** on any
ticket). Trace encrypts it and never shows it again. The server needs `TRACE_SECRET_KEY` set.

![Claude's page in Apps, with a monthly token limit and what has been used](../images/guide/ai-limit.webp)

The same page has a **Monthly token limit**. At the limit, AI help stops until the next month (UTC) or until an admin
raises it. Everything else in Trace carries on.

There is also a **Daily limit per person**. It caps how many tokens one person or [agent token](../CLI.md#ai-agents) may use in a
day (UTC), so a single runaway or misused caller can't drain the whole month's budget on its own. Leave it blank to turn it off.

### Choose the model

Under **Model**, on the same page, an admin picks which Claude model writes. Opus writes best. Sonnet and Haiku cost less.

### Use a model of your own

Trace can use a model on your own computer or network instead, so that nothing leaves it. It needs a model server that
speaks Anthropic's Messages API, such as [Ollama](https://ollama.com). With Ollama on the same computer as Trace:

1. Get a model: `ollama pull qwen3:8b`. Let Docker reach Ollama by starting it with `OLLAMA_HOST=0.0.0.0`.
   That opens it to your whole network, so keep port 11434 closed in your firewall.
2. Put `ANTHROPIC_BASE_URL=http://host.docker.internal:11434` in `.env`, and run `docker compose up -d`.
3. In **Apps > Claude**, paste any 20 characters as the key, since Ollama doesn't check it. Then type `qwen3:8b` under **Model**.

![The model a workspace uses, on a Trace with a model server of its own](../images/guide/ai-own-model.webp)

Small models write weaker drafts than Claude, and are slow without a graphics card: drafting one test case with `qwen3:4b`
took about two minutes on a plain processor. Trace asks again when an answer doesn't fit, and a person still accepts
every result.

## Draft tests from a story

![Two AI drafts on a story, each waiting to be accepted or rejected](../images/guide/ticket-drafts.webp)

On a story, open **AI test drafts** and choose **Draft tests with AI**. Each draft names the criterion it covers.
Edit it, then **Accept as test case** or **Reject**.

![Rejecting a draft: a reason in one click, and a short note](../images/guide/ai-reject.webp)

When you reject a draft, Trace asks why. It is optional and takes one click. **The next drafts in the same project learn
from it**: the model is shown the last few rejections with their reasons, and a few accepted cases as your team left them,
so it writes the way your team does. Nothing goes from one project to another.

## Generate from requirements

![Generate from requirements: a failed check because one criterion has no case](../images/guide/generate.webp)

For a careful job, use **Test Management > Generate from requirements**:

1. Pick a ticket. Trace lists what it will read: the ticket, its epic, linked items and linked Confluence pages, and what the
   project's wiki, code, app and tests already say about it. Paste notes to add more.
2. The model weighs each source first: does it agree with the ticket, add to it, or conflict with it? It also says which of your
   tests need an update. Then it writes down the requirement: criteria, rules, what must never happen, open questions and assumptions.
3. It then drafts cases. Each one names the criterion it traces to and the risk it guards against.
4. **Fixed checks give the verdict**, not the model. In the picture it is a FAIL, because one criterion has no case.
5. Accept, edit or reject each case.

Each time makes a new version, and older ones stay. To see them, change what one says, or do several stories together, use the
[story map](mind-maps.md#story-map).

## Where else AI can help

| Where | What it writes | What it never does |
| --- | --- | --- |
| A ticket's comments | A reply, a status update, a summary | Post anything |
| A ticket's description | A clearer version | Save it |
| Failure triage | A review of the groups and the bug drafts | File a bug |
| [Project plan](project-plan.md#draft-with-ai) | Risks, tickets, plan pages and tests that are missing | Add one before you accept it, or decide a change |
| Release brief | The explanation | Set the verdict or score |
| A ticket's code | What changed, and which criteria it seems to address | Set the risk level |
| Commits with no ticket | A likely ticket | Link one |
| Browser steps | A rewrite of a step it can't read | Guess when unsure |

## See whether Trace's AI is worth it

![Trace's own AI: what people kept, changed and turned down for each feature](../images/guide/ai-usage.webp)

Open **Test Management > AI quality** and choose **Trace's own AI**. For each feature it shows:

- **Kept by people**: used as written, changed first, or turned down. This is the score. No model marks its own work.
- The range the true share is likely in. Ten decisions say little, so the range is wide until there are more.
- How long it usually takes, the slowest 5%, tokens used and requests that failed.

Choose a feature to see why drafts were turned down, and to compare versions: a new row starts when Trace's instructions
or the model change. Trace says one version is better only when chance is an unlikely reason, and never with fewer than 30
decisions on each side.

## Test your own AI feature

![AI quality: an agent's evaluation, held to a gate it doesn't pass](../images/guide/ai-quality.webp)

**Test Management > AI quality** is for teams that build an AI assistant or agent. Import many tries of each task and it shows:

- **Task success**, and **repeatability** (pass^k): how often *every one* of k tries succeeds. The gap between the two is
  how often a customer sees it fail at something it can do.
- Tool-call correctness, business rules kept, hallucination rate, prompt-injection success, unauthorised actions,
  recovery, consistency, latency and cost.

Each evaluation is held to the project's **gate**. The gate can block, but it never approves: its best answer is
"awaiting approval", and a person decides with a note. This needs no AI key.

To import, choose **Import evaluation** and give it a qa_agent metrics file, or
your own tries as JSON Lines. [`examples/ai-eval`](../../examples/ai-eval) has a sample.

## Why it works this way

- **You can trust the numbers**, since no model produces them.
- **Your key, your account.** Trace has no key of its own and sends nothing to a model until someone asks it to.
- **It sees little.** Story text, failure messages, commit messages and file names, never code diffs.
  Generating from requirements also sees the project's wiki pages, tests, and the names, fields and messages of the app's pages.
- **Secrets stay home.** Before a request leaves, keys, passwords, card numbers and email addresses that Trace recognises
  are swapped for placeholders such as `[[EMAIL_1]]`, and put back in the answer. It finds the common shapes, not every
  secret, so keep real ones out of tickets.
- **A ticket can't give it orders.** Text from people can't close the tags around it, and links the model made up are
  taken out of what it writes. This makes a planted instruction much less likely to work, not impossible, which is why a
  person still accepts everything.

## Technical notes

| | |
| --- | --- |
| Permissions | Workspace admin for the key; Write test cases to draft and accept; Manage test runs to import an evaluation; Approve test cases to decide on it; Administer project for the gate; Browse project to see how Trace's own AI does |
| API | `apps/api/src/ai` (every feature calls `AiService.ask`, which checks the limit and writes the log; `provider.ts` calls the model with a schema for each answer and asks once more when an answer doesn't fit; `guard.ts` hides secrets and fences text; `feedback.ts` picks the examples; `usage.ts` compares versions), `apps/api/src/ai-quality` |
| Prompt version | A fingerprint of a feature's instructions and answer shape. It does not change when only the way a ticket is laid out in the prompt does |
| The log | One `ai_calls` row for each request: feature, version, model, time, tokens, failure and outcome. Never the words sent or received |
| Web | `TestDesign.tsx`, `AiQuality.tsx`, `AiUsage.tsx`, `RejectDraft.tsx`, `StoryPanel.tsx` |
| Tables | `ai_settings`, `ai_calls`, `ai_drafts`, `test_designs`, `ai_evals`, `ai_quality_gates` |
| Private networks | `ANTHROPIC_BASE_URL` points it at a gateway or model server of yours. A model whose name doesn't start with `claude-` is told the shape of the answer in words too, and needs that setting |
| CLI | `trace draft SHOP-6`, `trace drafts SHOP-6`, `trace accept DRAFT_ID` |
