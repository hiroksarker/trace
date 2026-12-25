#!/usr/bin/env bash
# Adds a small docs space to the SHOP project that scripts/seed-demo.sh makes: requirements with
# live item links and a checklist, a card payments spec under them, a test plan and release notes
# built from templates, a runbook and a decision record, plus a comment.
# Usage: API=http://localhost:3000 TOKEN=trc_... WS=<workspace id> scripts/seed-docs.sh
set -euo pipefail
API=${API:-http://localhost:3000}
: "${TOKEN:?set TOKEN (printed by seed-demo.sh)}" "${WS:?set WS (printed by seed-demo.sh)}"

call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" ${3:+-d "$3"}
}
# page TITLE EMOJI PARENT BODY -> the new page's number
page() {
  call POST /v1/projects/SHOP/docs "$(jq -n --arg t "$1" --arg e "$2" --arg p "$3" --arg b "$4" \
    '{title: $t, emoji: $e, body: $b} + (if $p == "" then {} else {parent: ($p | tonumber)} end)')" | jq -r .number
}

REQ=$(page 'Checkout v2 requirements' '🎯' '' "$(cat <<'MD'
> [!INFO]
> **Owner:** Payments squad · **Target release:** 2.0 · **Spec review:** Thursday

## Problem
A third of shoppers who reach the payment step leave. Most of them abandon on mobile, where the card form is slow and loses focus (SHOP-12).

## Goals
- Paying by card takes under 30 seconds on a phone
- Returning shoppers pay with a saved card in two taps
- No checkout change ships without its acceptance criteria covered by passing tests

## User stories
| Story | Why it matters |
| --- | --- |
| SHOP-2 | The core of checkout |
| SHOP-3 | Returning shoppers convert twice as often |
| SHOP-4 | Marketing runs codes every week |
| SHOP-6 | First-time shoppers won't make an account |

See [[Card payments spec]] for the details of the card flow, and [[Checkout test plan]] for how we prove it.

## Still to plan
- [ ] Show the delivery date before payment
- [ ] Let shoppers split payment across two cards
- [ ] Remember the last delivery address
- [x] Agree the 3-D Secure provider

## Work in progress
```tql
project = SHOP AND parent = SHOP-1 AND status != done
```
MD
)")

SPEC=$(page 'Card payments spec' '💳' "$REQ" "$(cat <<'MD'
Covers SHOP-2 (pay by card) and SHOP-3 (save cards). Part of [[Checkout v2 requirements]].

## Flow
1. The shopper enters the card number, expiry and CVC
2. We tokenise the card in the browser; the number never reaches our servers
3. If the bank asks, the 3-D Secure challenge opens in place (SHOP-TC-7)
4. On success the order is confirmed and the email goes out (SHOP-5)

> [!WARNING]
> Never log the card number, even masked. Our PCI scope depends on it.

## Errors
| Case | Message | Test |
| --- | --- | --- |
| Declined | "Your bank declined the card. Try another one." | SHOP-TC-2 |
| Expired | "This card has expired." |  |
| Network | "We couldn't reach your bank. Try again." |  |

## Known bugs
```tql
project = SHOP AND type = bug AND status != done
```
MD
)")

PLAN=$(call POST /v1/projects/SHOP/docs "$(jq -n --argjson p "$REQ" '{title: "Checkout test plan", template: "test-plan", release: "2.0", parent: $p}')" | jq -r .number)
call POST /v1/projects/SHOP/docs '{"title":"Release notes 2.0","template":"release-notes","release":"2.0"}' >/dev/null

page 'Payments runbook' '🛠️' '' "$(cat <<'MD'
> [!DANGER]
> Payments are down when more than 5% of card attempts fail for 5 minutes. Page the on-call engineer.

## Check
1. Open the payments dashboard and compare the failure rate with yesterday
2. Check the provider's status page
3. Look for a deploy in the last hour: `git log --since=1.hour`

## Roll back
1. Find the last good release
2. Run the deploy job with that version
3. Watch the failure rate for 10 minutes

## Contacts
| Role | Who |
| --- | --- |
| On call | Payments squad rota |
| Provider | Support line, account 4412 |
MD
)" >/dev/null

call POST /v1/projects/SHOP/docs '{"title":"Use a hosted card vault","template":"decision"}' >/dev/null
call POST /v1/projects/SHOP/docs '{"title":"Sprint 7 planning","template":"meeting"}' >/dev/null

call POST "/v1/projects/SHOP/docs/$SPEC/comments" '{"body":"Do we need 3-D Secure for UK cards too, or only EU?","quote":"If the bank asks, the 3-D Secure challenge opens in place"}' >/dev/null
call PATCH "/v1/projects/SHOP/docs/$SPEC" '{"status":"verified"}' >/dev/null
call PATCH "/v1/projects/SHOP/docs/$REQ" '{"status":"in_review"}' >/dev/null
echo "docs space ready: $(call GET /v1/projects/SHOP/docs | jq length) pages (requirements SHOP-DOC-$REQ, spec SHOP-DOC-$SPEC, test plan SHOP-DOC-$PLAN)"
