#!/usr/bin/env bash
# End-to-end check of the core loop against a running stack:
# sign-up -> invite -> story -> criteria -> test cases -> run -> failure -> bug
# -> readiness, a CI report through the Go ingest service with an agent token,
# AI test drafts, search and dashboards, imports and GitHub links, and role and broker access checks.
# Usage: API=http://localhost:3000 INGEST=http://localhost:3001 scripts/smoke.sh
# Needs curl, jq and openssl; the MQTT checks also need mosquitto_sub.
set -euo pipefail
API=${API:-http://localhost:3000}
INGEST=${INGEST:-http://localhost:3001}
MQTT_HOST=${MQTT_HOST:-localhost}
here=$(cd "$(dirname "$0")" && pwd)
TOKEN=""
WS=""

call() { # call METHOD PATH [JSON]
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}
status() { # status METHOD PATH [JSON] -> HTTP status only
  curl -s -o /dev/null -w '%{http_code}' -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}
expect() { [ "$2" = "$3" ] && echo "ok: $1" || { echo "FAIL: $1 (got $2, want $3)"; exit 1; }; }

n=$RANDOM
expect "API refuses calls without a token" "$(status GET /v1/projects)" 401

SIGNUP=$(call POST /v1/auth/signup "{\"email\":\"qa$n@example.com\",\"name\":\"QA\",\"password\":\"correct horse battery\",\"workspaceName\":\"Smoke $n\"}")
TOKEN=$(echo "$SIGNUP" | jq -r .token)
WS=$(echo "$SIGNUP" | jq -r .workspace.id)
QA_TOKEN=$TOKEN

INVITE=$(call POST /v1/members "{\"email\":\"dev$n@example.com\",\"name\":\"Dev\"}")
DEV=$(echo "$INVITE" | jq -r .id)
DEV_TOKEN=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$(echo "$INVITE" | jq -r .inviteToken)\",\"password\":\"another long password\"}" | jq -r .token)
expect "invited member can sign in" "$(TOKEN= WS= status POST /v1/auth/login "{\"email\":\"dev$n@example.com\",\"password\":\"another long password\"}")" 200

VIEWER=$(call POST /v1/members "{\"email\":\"viewer$n@example.com\",\"name\":\"Viewer\",\"role\":\"viewer\"}")
VIEWER_TOKEN=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$(echo "$VIEWER" | jq -r .inviteToken)\",\"password\":\"viewer password 1\"}" | jq -r .token)

KEY=SMK$((n % 1000))
call POST /v1/projects "{\"key\":\"$KEY\",\"name\":\"Smoke\",\"access\":\"open\"}" >/dev/null
expect "viewer can read" "$(TOKEN=$VIEWER_TOKEN status GET /v1/projects)" 200
expect "viewer cannot write" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/items '{"type":"task","title":"x"}')" 403
expect "member cannot add members" "$(TOKEN=$DEV_TOKEN status POST /v1/members '{"email":"x@example.com","name":"X"}')" 403
expect "outsider cannot read the workspace" "$(TOKEN=$VIEWER_TOKEN WS=00000000-0000-4000-8000-000000000000 status GET /v1/projects)" 403

# People: links, passwords and removing someone, and who may do it.
login_as() { TOKEN= WS= status POST /v1/auth/login "{\"email\":\"$1\",\"password\":\"$2\"}"; }
uid() { call GET /v1/members | jq -r --arg e "$1" '.[] | select(.email == $e) | .id'; }
ANN=ann$n@example.com
A=$(call POST /v1/members "{\"email\":\"$ANN\",\"name\":\"Ann\"}")
ANN_ID=$(echo "$A" | jq -r .id)
expect "an invited person shows as invited" "$(call GET /v1/members | jq -r --arg e "$ANN" '.[] | select(.email == $e) | .invited')" true
RIVAL=$(TOKEN= WS= call POST /v1/auth/signup "{\"email\":\"rival$n@example.com\",\"name\":\"Rival\",\"password\":\"correct horse battery\",\"workspaceName\":\"Rival $n\"}")
RT=$(echo "$RIVAL" | jq -r .token); RW=$(echo "$RIVAL" | jq -r .workspace.id)
expect "adding an account whose email nobody showed to be theirs asks first" "$(TOKEN=$RT WS=$RW status POST /v1/members "{\"email\":\"$ANN\",\"name\":\"Ann\"}")" 409
STOLEN=$(TOKEN=$RT WS=$RW call POST /v1/members "{\"email\":\"$ANN\",\"name\":\"Ann\",\"unproved\":true}")
expect "another workspace can't get a link to a pending invite" "$(echo "$STOLEN" | jq -r .inviteToken)" null
expect "nor ask for one" "$(TOKEN=$RT WS=$RW status POST "/v1/members/$(echo "$STOLEN" | jq -r .id)/link")" 403
expect "nor can her own admin once she is in both" "$(status POST /v1/members/$ANN_ID/link)" 403
TOKEN=$RT WS=$RW call DELETE "/v1/members/$(echo "$STOLEN" | jq -r .id)" >/dev/null
L=$(call POST /v1/members/$ANN_ID/link)
expect "a new invite link replaces the old one" "$(TOKEN= WS= status POST /v1/auth/link "{\"token\":\"$(echo "$A" | jq -r .inviteToken)\"}")" 401
expect "a link says whose it is" "$(TOKEN= WS= call POST /v1/auth/link "{\"token\":\"$(echo "$L" | jq -r .token)\"}" | jq -r '"\(.email) \(.reset)"')" "$ANN false"
ANN_TOKEN=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$(echo "$L" | jq -r .token)\",\"password\":\"anns first password\"}" | jq -r .token)
expect "a link works once" "$(TOKEN= WS= status POST /v1/auth/accept-invite "{\"token\":\"$(echo "$L" | jq -r .token)\",\"password\":\"someone elses pass\"}")" 401
expect "changing a password needs the current one" "$(TOKEN=$ANN_TOKEN WS= status POST /v1/auth/password '{"current":"wrong wrong","password":"anns second password"}')" 400
ANN_OTHER=$(TOKEN= WS= call POST /v1/auth/login "{\"email\":\"$ANN\",\"password\":\"anns first password\"}" | jq -r .token)
ANN_CI=$(TOKEN=$ANN_TOKEN WS= call POST /v1/tokens '{"name":"ann-ci","kind":"personal"}')
expect "a token lasts a year unless told otherwise" "$(echo "$ANN_CI" | jq '(.expires_at[0:10] + "T00:00:00Z" | fromdate) - now | . / 86400 | . > 363 and . < 366')" true
ANN_CI=$(echo "$ANN_CI" | jq -r .token)
expect "a token can't make another" "$(TOKEN=$ANN_CI WS= status POST /v1/tokens '{"name":"more","kind":"personal"}')" 403
expect "a password can be changed" "$(TOKEN=$ANN_TOKEN WS= status POST /v1/auth/password '{"current":"anns first password","password":"anns middle password","endTokens":false}')" 200
expect "which keeps tokens for scripts if asked to" "$(TOKEN=$ANN_CI WS= status GET /v1/me)" 200
expect "and ends them otherwise" "$(TOKEN=$ANN_TOKEN WS= status POST /v1/auth/password '{"current":"anns middle password","password":"anns second password"}') $(TOKEN=$ANN_CI WS= status GET /v1/me)" "200 401"
expect "it ends other sessions, not this one" "$(TOKEN=$ANN_OTHER WS= status GET /v1/me) $(TOKEN=$ANN_TOKEN WS= status GET /v1/me)" "401 200"
expect "members can't make links or remove people" "$(TOKEN=$DEV_TOKEN status POST /v1/members/$ANN_ID/link) $(TOKEN=$DEV_TOKEN status DELETE /v1/members/$ANN_ID)" "403 403"
call PATCH /v1/members/$DEV '{"role":"admin"}' >/dev/null
expect "an admin can't reset or remove an owner" "$(TOKEN=$DEV_TOKEN status POST "/v1/members/$(uid qa$n@example.com)/link") $(TOKEN=$DEV_TOKEN status DELETE "/v1/members/$(uid qa$n@example.com)")" "403 403"
call PATCH /v1/members/$DEV '{"role":"member"}' >/dev/null
R=$(call POST /v1/members/$ANN_ID/link)
expect "an admin can reset a password" "$(echo "$R" | jq -r .reset) $(TOKEN= WS= status POST /v1/auth/accept-invite "{\"token\":\"$(echo "$R" | jq -r .token)\",\"password\":\"anns third password\"}")" "true 200"
expect "only the new password works" "$(login_as "$ANN" "anns second password") $(login_as "$ANN" "anns third password")" "401 200"
ANN_TOKEN=$(TOKEN= WS= call POST /v1/auth/login "{\"email\":\"$ANN\",\"password\":\"anns third password\"}" | jq -r .token)
ANN_BOT=$(TOKEN=$ANN_TOKEN WS= call POST /v1/tokens "{\"name\":\"ann-bot\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}" | jq -r .token)
expect "nobody removes themselves" "$(status DELETE "/v1/members/$(uid qa$n@example.com)")" 400
call DELETE /v1/members/$ANN_ID >/dev/null
expect "a removed person and their agents are out" "$(TOKEN=$ANN_TOKEN status GET /v1/projects) $(TOKEN=$ANN_BOT WS= status GET /v1/projects)" "403 403"
expect "and can't be picked, but admins still see them" "$(call GET /v1/members | jq --arg e "$ANN" '[.[] | select(.email == $e)] | length') $(call GET '/v1/members?all=true' | jq --arg e "$ANN" '[.[] | select(.email == $e and .removed)] | length')" "0 1"
expect "adding them back keeps who they are" "$(call POST /v1/members "{\"email\":\"$ANN\",\"name\":\"Ann\"}" | jq -r .id)" "$ANN_ID"
expect "and they are in again" "$(TOKEN=$ANN_TOKEN status GET /v1/projects)" 200
if [ "$(curl -fsS "$API/v1/auth/sso" | jq -r .passwordEmail)" = true ]; then
  expect "forgot password answers the same for anyone" "$(TOKEN= WS= call POST /v1/auth/forgot "{\"email\":\"$ANN\"}" | jq -c .)" "$(TOKEN= WS= call POST /v1/auth/forgot '{"email":"nobody@example.com"}' | jq -c .)"
else
  expect "without email, forgot password points to an admin" "$(TOKEN= WS= status POST /v1/auth/forgot "{\"email\":\"$ANN\"}")" 400
fi
call DELETE /v1/members/$ANN_ID >/dev/null

REL=$(call POST /v1/projects/$KEY/releases '{"name":"1.0"}' | jq -r .id)
STORY=$(call POST /v1/projects/$KEY/items "{\"type\":\"story\",\"title\":\"Pay by card\",\"releaseId\":\"$REL\",\"assigneeId\":\"$DEV\",\"criteria\":[\"Valid card is charged\",\"Expired card is rejected\"]}")
SREF=$(echo "$STORY" | jq -r .ref)
CRITERIA=$(call GET /v1/items/$SREF | jq -r '.criteria[].id')
C1=$(echo "$CRITERIA" | sed -n 1p); C2=$(echo "$CRITERIA" | sed -n 2p)

T1=$(call POST /v1/projects/$KEY/cases '{"title":"Pay with a valid card","steps":[{"action":"Pay with 4242","expected":"Order confirmed"}],"automationKey":"checkout.spec.ts > pays by card"}' | jq -r .ref)
T2=$(call POST /v1/projects/$KEY/cases '{"title":"Expired card is rejected","steps":[{"action":"Pay with an expired card","expected":"Error shown"}],"automationKey":"checkout.spec.ts > rejects expired card"}' | jq -r .ref)
call POST /v1/criteria/$C1/coverage "{\"testCaseRef\":\"$T1\"}" >/dev/null
call POST /v1/criteria/$C2/coverage "{\"testCaseRef\":\"$T2\"}" >/dev/null

RUN=$(call POST /v1/projects/$KEY/runs "{\"name\":\"Release 1.0 regression\",\"scope\":\"release\",\"releaseId\":\"$REL\"}" | jq -r .ref)
call POST /v1/runs/$RUN/results "{\"caseRef\":\"$T1\",\"status\":\"passed\"}" >/dev/null
call POST /v1/runs/$RUN/results "{\"caseRef\":\"$T2\",\"status\":\"failed\",\"message\":\"No error shown\"}" >/dev/null
BUG=$(call POST /v1/runs/$RUN/results/$T2/defect '{"severity":"critical"}')
echo "bug: $(echo "$BUG" | jq -c '{ref, parent_ref, severity, status}')"
expect "critical bug blocks the release" "$(call GET /v1/releases/$REL/readiness | jq -r .verdict)" no-go

AGENT_TOKEN=$(call POST /v1/tokens "{\"name\":\"ci\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}" | jq -r .token)
expect "ingest refuses a bad token" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$INGEST/v1/projects/$KEY/junit" -H 'authorization: Bearer nope' --data-binary @"$here/../examples/junit-sample.xml")" 401
echo "CI upload: $(curl -fsS -X POST "$INGEST/v1/projects/$KEY/junit?name=CI%201&release=$REL&commit=abc123" \
  -H "authorization: Bearer $AGENT_TOKEN" --data-binary @"$here/../examples/junit-sample.xml" | jq -c .)"
expect "agent token acts as agent:ci" "$(TOKEN=$AGENT_TOKEN WS= call GET /v1/me | jq -r .actor)" agent:ci

# Two agents cannot hold the same item.
AGENT2=$(call POST /v1/tokens "{\"name\":\"second\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}" | jq -r .token)
BREF=$(echo "$BUG" | jq -r .ref)
expect "agent claims the bug" "$(TOKEN=$AGENT_TOKEN WS= call POST /v1/items/$BREF/claim | jq -r .claimed_by)" agent:ci
expect "second agent is refused" "$(TOKEN=$AGENT2 WS= status POST /v1/items/$BREF/claim)" 409
expect "next skips claimed items" "$(TOKEN=$AGENT2 WS= status GET /v1/projects/$KEY/next)" 404
expect "holder releases it" "$(TOKEN=$AGENT_TOKEN WS= call DELETE /v1/items/$BREF/claim | jq -r .claimed_by)" null

call PATCH /v1/items/$BREF '{"status":"done"}' >/dev/null
call POST /v1/runs/$RUN/results "{\"caseRef\":\"$T2\",\"status\":\"passed\"}" >/dev/null
READY=$(call GET /v1/releases/$REL/readiness)
echo "readiness after fix: $(echo "$READY" | jq -c '{score, verdict, reasons}')"
expect "release is a go after the fix" "$(echo "$READY" | jq -r .verdict)" go

# TQL search, saved queries and the dashboard.
search() { curl -fsS -G "$API/v1/search" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" --data-urlencode "q=$1"; }
expect "search finds the open critical bug" "$(search "project = $KEY AND type = bug AND severity = critical" | jq -r '.items[0].ref')" "$(echo "$BUG" | jq -r .ref)"
expect "search finds the story by text, coverage and assignee" "$(search "text ~ card AND coverage = full AND assignee is not empty" | jq -r '[.items[].ref] | join(",")')" "$SREF"
expect "a bad query explains itself" "$(status GET "/v1/search?q=status%20%3D%20shipped")" 400
OTHER=$(TOKEN= WS= call POST /v1/auth/signup "{\"email\":\"other$n@example.com\",\"name\":\"Other\",\"password\":\"correct horse battery\",\"workspaceName\":\"Other $n\"}")
expect "another workspace cannot search these items" "$(TOKEN=$(echo "$OTHER" | jq -r .token) WS=$(echo "$OTHER" | jq -r .workspace.id) search "project = $KEY" | jq .total)" 0
call POST /v1/queries "{\"name\":\"Open bugs\",\"query\":\"project = $KEY AND type = bug AND status != done\",\"shared\":true}" >/dev/null
DASH=$(TOKEN=$DEV_TOKEN call GET /v1/projects/$KEY/dashboard)
echo "dashboard: $(echo "$DASH" | jq -c '{sprint, openBugs, storyCoverage, runs: (.runs | length)}')"
expect "the summary shows the running sprint only, and this project runs none" "$(echo "$DASH" | jq -r '"\(.sprint) \(.runs | length) \(.work | length)"')" "null 0 0"
expect "the shared query is listed for a teammate" "$(TOKEN=$DEV_TOKEN call GET /v1/queries | jq -r '[.[] | select(.name == "Open bugs")] | length')" 1
expect "the story picker finds the story by its key, a few at a time" "$(call GET "/v1/projects/$KEY/items/pick?text=$SREF" | jq -r '.[0].ref')" "$SREF"

# Jira and TestRail imports, and GitHub links.
imp() { curl -fsS -X POST "$API/v1/projects/$1/import/$2${4:-}" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: text/csv' --data-binary "@$here/../examples/$3"; }
IKEY=IMP$((n % 1000))
call POST /v1/projects "{\"key\":\"$IKEY\",\"name\":\"Imported\",\"access\":\"open\"}" >/dev/null
expect "members cannot import" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/v1/projects/$IKEY/import/jira" -H "authorization: Bearer $DEV_TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: text/csv' --data-binary "@$here/../examples/jira-export.csv")" 403
expect "a dry run changes nothing" "$(imp $IKEY jira jira-export.csv '?dryRun=true' | jq .created) $(call GET /v1/projects/$IKEY/items | jq length)" "6 0"
JIRA=$(imp $IKEY jira jira-export.csv)
expect "Jira issues are imported with their keys mapped" "$(echo "$JIRA" | jq -r '.mapping["SHOP-2"]')" "$IKEY-2"
expect "story keeps its criteria, parent and status" "$(call GET /v1/items/$IKEY-2 | jq -r '[(.criteria | length), .parent_ref, .status] | join(" ")')" "3 $IKEY-1 in_review"
expect "importing again skips what exists" "$(imp $IKEY jira jira-export.csv | jq -r '[.created, .skipped] | join(" ")')" "0 6"
expect "TestRail cases are imported with steps" "$(imp $IKEY testrail testrail-export.csv | jq -r '.created') $(call GET /v1/cases/$IKEY-TC-1 | jq '.steps | length')" "3 2"

# Import straight from Jira, against scripts/fake-jira.mjs (JIRA_EXTRA_HOSTS=localhost:4030).
JIRA_SITE=${JIRA_SITE:-http://localhost:4030}
if curl -fs -o /dev/null -u qa@example.com:fake-jira-token "$JIRA_SITE/rest/api/3/myself"; then
  JIRA() { curl -fs -u qa@example.com:fake-jira-token -H 'content-type: application/json' -X "$1" "$JIRA_SITE$2" ${3:+-d "$3"}; }
  JIRA POST /__reset >/dev/null || true # the fake's issues as they started, if an earlier run changed them
  expect "members cannot connect Jira" "$(TOKEN=$DEV_TOKEN status PUT /v1/jira/settings "{\"site\":\"$JIRA_SITE\",\"email\":\"qa@example.com\",\"token\":\"fake-jira-token\"}")" 403
  expect "a wrong Jira token is refused" "$(status PUT /v1/jira/settings "{\"site\":\"$JIRA_SITE\",\"email\":\"qa@example.com\",\"token\":\"not-the-token\"}")" 400
  expect "only Jira Cloud sites can be saved" "$(status PUT /v1/jira/settings '{"site":"https://169.254.169.254","email":"qa@example.com","token":"fake-jira-token"}')" 400
  JS=$(call PUT /v1/jira/settings "{\"site\":\"$JIRA_SITE\",\"email\":\"qa@example.com\",\"token\":\"fake-jira-token\"}")
  expect "Jira connects and the token is never returned" "$(echo "$JS" | jq -r '[.connected, .accountName, (tostring | contains("fake-jira-token"))] | join(" ")')" "true QA Bot false"
  call POST /v1/projects '{"key":"FJ","name":"From Jira","access":"open"}' >/dev/null
  PULL() { call POST "/v1/projects/FJ/import/jira-api$1" "{\"jql\":\"project = FJ ORDER BY updated DESC\"$2}"; }
  expect "a Jira preview reads every page and changes nothing" "$(PULL '?dryRun=true' '' | jq -r '[.fetched, .created] | join(" ")') $(call GET /v1/projects/FJ/items | jq length)" "240 240 0"
  expect "the limit stops paging and says so" "$(PULL '?dryRun=true' ',"limit":150' | jq -r '[.fetched, (.warnings[0] | startswith("stopped at 150"))] | join(" ")')" "150 true"
  expect "pulled issues keep their Jira keys" "$(PULL '' '' | jq -r '[.created, .mapping["FJ-1013"]] | join(" ")')" "240 FJ-1013"
  expect "a pulled story keeps criteria, parent, sprint label and Jira dates" "$(call GET /v1/items/FJ-1013 | jq -r '[(.criteria | length), .parent_ref, (.labels | index("loyalty") != null), .created_at[0:10]] | join(" ")')" "2 FJ-1006 true 2026-08-05"
  expect "story points come over from either points field, and earlier sprints with them" "$(call GET /v1/items/FJ-1013 | jq -r .story_points) $(call GET /v1/items/FJ-1009 | jq -r .story_points) $(call GET /v1/projects/FJ/sprint-reports | jq -c '[.report.sprint.name, .report.teams[0].last.name, .report.teams[0].last.completed, ([.report.teams[0].plan.items[].carriedTimes] | unique)]')" "1.5 2 [\"Sprint 91\",\"Sprint 90\",0,[1]]"
  expect "a pulled epic keeps its Jira due date" "$(call GET /v1/items/FJ-1001 | jq -r '[.due_date, .start_date] | join(" ")')" "2027-03-15 "
  expect "pulling again skips what exists" "$(PULL '' '' | jq -r '[.created, .skipped] | join(" ")')" "0 240"
  expect "a bad JQL comes back as Jira's message" "$(curl -s -X POST "$API/v1/projects/FJ/import/jira-api" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"jql":"order by updated"}' | jq -r .message)" "Jira says: Unbounded JQL queries are not allowed here. Please add a search restriction."

  # A whole-project sync, in batches, with children imported before their parents.
  call POST /v1/projects '{"key":"FS","name":"Synced from Jira","access":"open"}' >/dev/null
  expect "a slice of children waits for parents" "$(call POST /v1/projects/FS/import/jira-api '{"jql":"project = FJ AND key > FJ-1008 ORDER BY key ASC","limit":30}' | jq -r '[.warnings[] | select(contains("isn'"'"'t imported yet"))] | length')" 1
  expect "members cannot start a sync" "$(TOKEN=$DEV_TOKEN status POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ"}')" 403
  expect "a sync starts with Jira's count" "$(call POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ ORDER BY created DESC"}' | jq -r '[.status, .total, .query] | join(" ")')" "running 240 project = FJ"
  for _ in $(seq 1 60); do [ "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r .status)" = running ] || break; sleep 0.5; done
  expect "the sync copies everything and skips the slice" "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r '[.status, .fetched, .created, .skipped, .cursor] | join(" ")')" "done 240 210 30 FJ-1240"
  expect "every issue but the 8 epics has its parent, including the slice imported first" "$(call GET /v1/projects/FS/items | jq '[.[] | select(.parent_id != null)] | length')" 232
  expect "Jira statuses join the workflow in their stages" "$(call GET /v1/projects/FS/workflow | jq -r '[.[] | select(.name == "Ready for QA" or .name == "IN PROD") | "\(.name):\(.stage):\(.items)"] | join(",")')" "Ready for QA:in_review:24,IN PROD:done:48"
  expect "Jira components become the project's components" "$(call GET /v1/projects/FS/components | jq -r '[.[] | select(.name == "Payment processors" or .name == "Core") | "\(.name):\(.items)"] | join(",")')" "Core:34,Payment processors:34"
  expect "an issue keeps all its Jira components, and no component labels" "$(call GET /v1/projects/FS/items | jq -r '[.[] | select(.components == ["Core", "Payment processors"])] | length'),$(call GET /v1/projects/FS/items | jq '[.[] | select(any(.labels[]; startswith("component:")))] | length')" "34,0"
  expect "Jira issue types join the project's types, subtasks marked" "$(call GET /v1/projects/FS/issue-types | jq -r '[.[] | select(.position > 4) | "\(.name):\(.base):\(.subtask):\(.items)"] | join(",")')" "Dev Subtask:task:true:11,Customer Ask:task:false:13,QA Subtask:task:true:5"
  JSUB=$(call GET "/v1/projects/FS/items?issueType=Dev%20Subtask" | jq -c '[.[] | {ref, parent_ref}] | sort_by(.ref) | .[0]')
  expect "a Jira subtask sits under its story" "$(call GET "/v1/items/$(echo "$JSUB" | jq -r .parent_ref)" | jq -r --arg r "$(echo "$JSUB" | jq -r .ref)" '[.issue_type, ([.subtasks[].ref] | index($r) != null)] | join(" ")')" "Story true"
  expect "a later sync with nothing new or changed reads nothing" "$(call POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ"}' | jq -r .total)" 0
  for _ in $(seq 1 60); do [ "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r .status)" = running ] || break; sleep 0.5; done

  JREL=$(call GET /v1/projects/FS/releases | jq -c '[.[] | select(.name == "Release 7.07")][0]')
  JITEMS=$(call GET "/v1/releases/$(echo "$JREL" | jq -r .id)/items")
  JUAT=$(call GET "/v1/releases/$(call GET /v1/projects/FS/releases | jq -r '.[] | select(.name == "Release 6.1.9") | .id')/items")
  expect "a release's driver who isn't a member keeps their Jira name" "$(echo "$JREL" | jq -r '[.driver, .jira_driver] | join(" ")')" " Mia Chen"
  expect "a status counts under the category Jira gives it, not the one its name suggests" "$(echo "$JUAT" | jq -c '[.[] | select(.state == "Ready for UAT") | [.status, .category]] | unique')" '[["in_review","todo"]]'
  expect "a release's progress adds up as in Jira" "$(echo "$JITEMS" | jq -c '[(map(select(.category == "todo")) | length), (map(select(.category == "in_progress")) | length), (map(select(.category == "done")) | length)]')" "$(echo "$JREL" | jq -c '.progress | [.todo, .inProgress, .done]')"

  JM=$(call POST "/v1/projects/FS/import/jira-api?dryRun=true" '{"jql":"project = FJ","limit":240}' | jq -c .mapping)
  J9=$(echo "$JM" | jq -r '.["FJ-1009"]'); J10=$(echo "$JM" | jq -r '.["FJ-1010"]'); J200=$(echo "$JM" | jq -r '.["FJ-1200"]')
  expect "someone who isn't a member keeps their name on a ticket, and can't be picked for new ones" "$(call GET /v1/items/$J10 | jq -r .assignee) $(call GET /v1/members | jq '[.[] | select(.name == "Raj Patel")] | length')" "Raj Patel 0"
  expect "Jira's comments come with their authors, links and replies, without restricted ones" "$(call GET /v1/items/$J10/activity | jq -r '[.comments[] | "\(.author):\(.body):\(.parent_id != null)"] | join(",")')" "Raj Patel:See [the spec](https://example.com/spec):false,Mia Chen:See [this answer](https://example.com/spec):true"
  expect "every comment of a long talk comes" "$(call GET /v1/items/$J9/activity | jq '.comments | length')" 25
  expect "Jira's links are made once both tickets are here" "$(call GET /v1/items/$J200 | jq -r '[.issue_links[] | "\(.label) \(.ref)"] | join(",")')" "is blocked by $J10"

  # Keeping the copy up to date: Jira's changes come in, edits made in Trace stay.
  JMAP=$(call POST "/v1/projects/FS/import/jira-api?dryRun=true" '{"jql":"project = FJ AND key > FJ-1030 ORDER BY key ASC","limit":3}' | jq -c .mapping)
  JR1=$(echo "$JMAP" | jq -r '.["FJ-1031"]'); JR2=$(echo "$JMAP" | jq -r '.["FJ-1032"]'); JR3=$(echo "$JMAP" | jq -r '.["FJ-1033"]')
  call PATCH /v1/items/$JR2 '{"title":"Renamed in Trace"}' >/dev/null
  call PATCH /v1/items/$JR3 '{"priority":"high"}' >/dev/null
  JIRA PUT /rest/api/3/issue/FJ-1031 '{"fields":{"summary":"Renamed in Jira","status":{"name":"Ready for QA"}}}'
  JIRA PUT /rest/api/3/issue/FJ-1032 '{"fields":{"summary":"Also renamed in Jira"}}'
  JIRA PUT /rest/api/3/issue/FJ-1033 '{"fields":{"priority":{"name":"Highest"},"labels":["checkout","hotfix"]}}'
  JIRA POST /rest/api/3/issue '{"fields":{"summary":"Show allergens on the kiosk","components":[{"name":"Kiosk"}]}}' >/dev/null
  expect "a later sync reads the new issue and the changed ones" "$(call POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ"}' | jq -r .total)" 4
  for _ in $(seq 1 60); do [ "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r .status)" = running ] || break; sleep 0.5; done
  JDONE=$(call GET /v1/projects/FS/import/jira-api/sync)
  expect "it adds one issue and updates two (the third changed only a field edited in Trace)" "$(echo "$JDONE" | jq -r '[.status, .created, .updated, .skipped] | join(" ")')" "done 1 2 1"
  expect "Jira's changes reach the copy" "$(call GET /v1/items/$JR1 | jq -r '[.title, .state] | join(" / ")')" "Renamed in Jira / Ready for QA"
  expect "a field changed in Trace too keeps the Trace value, and the sync says so" "$(call GET /v1/items/$JR2 | jq -r .title) $(echo "$JDONE" | jq --arg r "$JR2 (title)" '[.warnings[] | select(contains($r))] | length')" "Renamed in Trace 1"
  expect "other fields of an item edited in Trace still update" "$(call GET /v1/items/$JR3 | jq -r '[.priority, (.labels | join("+"))] | join(" ")')" "high checkout+hotfix"
  expect "the item history shows what the sync changed" "$(call GET /v1/items/$JR1 | jq -r '.history[-1] | "\(.action) \(.changes.title.to) \(.changes.status.to)"')" "synced Renamed in Jira Ready for QA"
  call POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ"}' >/dev/null
  for _ in $(seq 1 60); do [ "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r .status)" = running ] || break; sleep 0.5; done
  expect "a sync right after changes nothing and reports nothing kept" "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r '[.created, .updated, ([.warnings[] | select(startswith("kept"))] | length)] | join(" ")')" "0 0 0"
  JIRA PUT /rest/api/3/issue/FJ-1010 '{"fields":{"customfield_10020":[{"name":"Sprint 92","state":"future"}]}}'
  JSUB=$(call GET /v1/items/$J10 | jq -r '.subtasks[0].ref')
  JWAS=$(call GET /v1/items/$JSUB | jq -r .sprint_id)
  call POST /v1/projects/FS/import/jira-api/sync '{"jql":"project = FJ"}' >/dev/null
  for _ in $(seq 1 60); do [ "$(call GET /v1/projects/FS/import/jira-api/sync | jq -r .status)" = running ] || break; sleep 0.5; done
  expect "a subtask moves to its parent's new sprint, though Jira doesn't say it changed" "$(call GET /v1/items/$JSUB | jq -r --arg was "$JWAS" --arg new "$(call GET /v1/items/$J10 | jq -r .sprint_id)" '[.sprint_id != $was, .sprint_id == $new] | join(" ")')" "true true"
  JIRA POST /__reset >/dev/null
  # The create form, per issue type, and a copy of Jira's.
  call POST /v1/projects "{\"key\":\"CF\",\"name\":\"Create form\",\"access\":\"open\"}" >/dev/null
  BUG_TYPE=$(call GET /v1/projects/CF/issue-types | jq -r '.[] | select(.name == "Bug") | .id')
  expect "a form starts with the usual fields" "$(call GET /v1/projects/CF/create-forms | jq -r --arg t "$BUG_TYPE" '.forms[] | select(.typeId == $t) | [.configured, .fields[0].id] | join(" ")')" "false description"
  expect "members cannot change the create form" "$(TOKEN=$DEV_TOKEN status PUT /v1/projects/CF/create-forms/$BUG_TYPE '{"fields":[]}')" 403
  expect "members cannot copy Jira's form" "$(TOKEN=$DEV_TOKEN status POST /v1/projects/CF/create-forms/from-jira '{"projectKey":"FJ"}')" 403
  expect "Jira's forms are copied per type" "$(call POST /v1/projects/CF/create-forms/from-jira '{"projectKey":"FJ"}' | jq -r '.types | join(",")')" "Epic,Story,Bug"
  CFORM=$(call GET /v1/projects/CF/create-forms)
  expect "with what Jira requires and starts with" "$(echo "$CFORM" | jq -r --arg t "$BUG_TYPE" '(.fields | map({key: .id, value: .name}) | from_entries) as $n | .forms[] | select(.typeId == $t) | [([.fields[] | select(.required) | $n[.id] // .id] | sort | join(",")), (.fields[] | select($n[.id] == "Triage") | .default)] | join(" | ")')" "Feature Flag,Partner,Product Type,Regression,Triage,components | Not Triaged"
  expect "copying again adds nothing" "$(call POST /v1/projects/CF/create-forms/from-jira '{"projectKey":"FJ"}' | jq -c '[.added, .updated]')" "[[],[]]"
  CFB=$(call POST /v1/projects/CF/items '{"type":"bug","title":"Several","estimate":"2h","fields":{"Partner":["City Zoo","Harbour Arena"]}}')
  expect "a field takes several choices" "$(echo "$CFB" | jq -c '[.estimate_minutes, ([.fields[] | arrays] | .[0] | sort)]')" '[120,["City Zoo","Harbour Arena"]]'
  expect "but only its own" "$(status POST /v1/projects/CF/items '{"type":"bug","title":"Wrong","fields":{"Partner":["Nobody"]}}')" 400
  expect "search matches any of several choices" "$(call GET "/v1/search?q=$(jq -rn '"project = CF AND \"Partner\" = \"City Zoo\"" | @uri')" | jq '.items | length')" 1
  expect "a link picker offers bugs and an epic picker does not" "$(call GET '/v1/projects/CF/items/pick?use=link' | jq length) $(call GET '/v1/projects/CF/items/pick?use=story' | jq length)" "1 0"
  expect "a form goes back to the usual one" "$(call DELETE /v1/projects/CF/create-forms/$BUG_TYPE | jq -r --arg t "$BUG_TYPE" '.forms[] | select(.typeId == $t) | .configured')" false
fi

# Import straight from TestRail, against scripts/fake-testrail.mjs (TESTRAIL_EXTRA_HOSTS=localhost:4040).
TR_SITE=${TR_SITE:-http://localhost:4040}
if curl -fs -o /dev/null -u qa@example.com:fake-testrail-key "$TR_SITE/index.php?/api/v2/get_current_user"; then
  expect "members cannot connect TestRail" "$(TOKEN=$DEV_TOKEN status PUT /v1/testrail/settings "{\"site\":\"$TR_SITE\",\"email\":\"qa@example.com\",\"key\":\"fake-testrail-key\"}")" 403
  expect "a wrong TestRail key is refused" "$(status PUT /v1/testrail/settings "{\"site\":\"$TR_SITE\",\"email\":\"qa@example.com\",\"key\":\"wrong-key\"}")" 400
  expect "only TestRail Cloud addresses can be saved" "$(status PUT /v1/testrail/settings '{"site":"https://10.0.0.1","email":"qa@example.com","key":"fake-testrail-key"}')" 400
  expect "TestRail connects and the key is never returned" "$(call PUT /v1/testrail/settings "{\"site\":\"$TR_SITE\",\"email\":\"qa@example.com\",\"key\":\"fake-testrail-key\"}" | jq -r '[.connected, .accountName, (tostring | contains("fake-testrail-key"))] | join(" ")')" "true QA Bot false"
  expect "open TestRail projects are listed with their suites" "$(call GET /v1/testrail/projects | jq -r '[length, (.[0].suites | length)] | join(" ")')" "1 2"
  expect "a TestRail preview reads every page of every suite and changes nothing" "$(call POST '/v1/projects/FS/import/testrail-api?dryRun=true' '{"project":1}' | jq -r '[.fetched, .created] | join(" ")') $(call GET /v1/projects/FS/cases | jq length)" "320 320 0"
  TRP=$(call POST /v1/projects/FS/import/testrail-api '{"project":1}')
  expect "TestRail cases are imported" "$(echo "$TRP" | jq -r '[.source, .created, .mapping.C1] | join(" ")')" "testrail-api 320 FS-TC-1"
  expect "a pulled case keeps steps, section and suite tags" "$(call GET /v1/cases/FS-TC-1 | jq -r '[(.steps | length), (.tags | index("suite:regression") != null), (.tags | index("menu") != null)] | join(" ")')" "2 true true"
  expect "pulling one suite again skips what exists" "$(call POST /v1/projects/FS/import/testrail-api '{"project":1,"suite":2}' | jq -r '[.created, .skipped] | join(" ")')" "0 20"
  # Runs and results: 12 nightly smoke runs plus one run inside a test plan, each test's latest result kept.
  curl -fs -X POST "$TR_SITE/__reset" -u qa@example.com:fake-testrail-key >/dev/null
  expect "members cannot pull TestRail runs" "$(TOKEN=$DEV_TOKEN status POST /v1/projects/FS/import/testrail-runs '{"project":1}')" 403
  expect "a runs preview for the last week changes nothing" "$(call POST '/v1/projects/FS/import/testrail-runs?dryRun=true' '{"project":1,"days":7}' | jq -r '[.source, .fetched, .created, .results] | join(" ")') $(call GET /v1/projects/FS/runs | jq '[.[] | select(.source == "testrail")] | length')" "testrail-runs 8 8 200 0"
  TRR=$(call POST /v1/projects/FS/import/testrail-runs '{"project":1}')
  expect "TestRail runs and plan runs are imported, milestones become releases (7.07 came from Jira)" "$(echo "$TRR" | jq -r '[.created, .results, (.createdReleases | sort | join(","))] | join(" ")')" "13 300 Release 7.06"
  expect "a failed result that names a Jira bug links it" "$(echo "$TRR" | jq -r .linkedDefects)" 1
  LAST=$(call GET /v1/projects/FS/runs | jq -r '[.[] | select(.name == "Smoke - nightly 11")][0].ref')
  expect "a TestRail run keeps its date, source and latest results" "$(call GET /v1/runs/$LAST | jq -r '[.source, .summary.passed, .summary.failed, ([.results[] | select(.attempts > 1)] | length), (.completed_at != null)] | join(" ")')" "testrail 17 3 2 true"
  expect "pulling runs again changes nothing" "$(call POST /v1/projects/FS/import/testrail-runs '{"project":1}' | jq -r '[.created, .updated, .skipped, .results] | join(" ")')" "0 0 13 0"
  curl -fs -X POST "$TR_SITE/index.php?/api/v2/add_result/12001" -u qa@example.com:fake-testrail-key -H 'content-type: application/json' -d '{"status_id":5,"comment":"Checkout button hidden"}' >/dev/null
  expect "a new result in an open run updates just that run" "$(call POST /v1/projects/FS/import/testrail-runs '{"project":1}' | jq -r '[.created, .updated, .results] | join(" ")')" "0 1 1"
  curl -fs -X POST "$TR_SITE/__reset" -u qa@example.com:fake-testrail-key >/dev/null
fi
GH=$(call PUT /v1/integrations/github)
SECRET=$(echo "$GH" | jq -r .secret)
HOOK="$API$(echo "$GH" | jq -r .webhookPath)"
PR="{\"action\":\"closed\",\"repository\":{\"full_name\":\"acme/shop\"},\"pull_request\":{\"number\":7,\"title\":\"$IKEY-2 Pay by card\",\"html_url\":\"https://github.com/acme/shop/pull/7\",\"state\":\"closed\",\"merged\":true,\"head\":{\"ref\":\"x\"},\"body\":\"\",\"user\":{\"login\":\"ann\"}}}"
SIG="sha256=$(printf '%s' "$PR" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')"
expect "a badly signed webhook is refused" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: pull_request' -H 'x-hub-signature-256: sha256=00' -d "$PR")" 401
expect "a signed webhook links the pull request" "$(curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: pull_request' -H "x-hub-signature-256: $SIG" -d "$PR" | jq .linked)" 1
expect "the item shows the merged pull request" "$(call GET /v1/items/$IKEY-2 | jq -r '.links[0].state')" merged

# Sprint reports: each team's velocity, what was carried over, capacity and the plan, kept when the sprint closes.
SR=SR$((n % 1000))
call POST /v1/projects "{\"key\":\"$SR\",\"name\":\"Sprint reports\",\"access\":\"open\"}" >/dev/null
QA_ID=$(call GET /v1/me | jq -r --arg w "$WS" '.workspaces[] | select(.id == $w) | .user_id')
sr() { call GET "/v1/projects/$SR/sprint-reports${1:+?sprint=$1}"; }
expect "a project without sprints has no report yet" "$(sr | jq -c '[.report, .teams]')" "[null,[]]"
sr_sprint() { call POST /v1/projects/$SR/sprints "{\"name\":\"$1\",\"future\":true}" | jq -r .id; }
sr_item() { call POST /v1/projects/$SR/items "$1" | jq -r .ref; }
SR1=$(sr_sprint "Sprint 1"); SR2=$(sr_sprint "Sprint 2")
SRT1=$(sr_item "{\"type\":\"task\",\"title\":\"Card form\",\"storyPoints\":5,\"sprintId\":\"$SR1\",\"assigneeId\":\"$DEV\"}")
SRT2=$(sr_item "{\"type\":\"task\",\"title\":\"Refunds\",\"storyPoints\":3,\"sprintId\":\"$SR1\",\"assigneeId\":\"$DEV\"}")
SRT3=$(sr_item "{\"type\":\"task\",\"title\":\"Regression pass\",\"storyPoints\":2,\"sprintId\":\"$SR1\",\"assigneeId\":\"$QA_ID\"}")
expect "without teams the report covers the whole project" "$(sr $SR1 | jq -c '[.report.teams[] | [.name, .plan.points]]')" '[["Sprint reports",10]]'
expect "viewers cannot set up teams" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$SR/teams '{"name":"X"}')" 403
expect "viewers can read the report" "$(TOKEN=$VIEWER_TOKEN status GET /v1/projects/$SR/sprint-reports)" 200
BUILD=$(call POST /v1/projects/$SR/teams "{\"name\":\"Build\",\"members\":[\"$DEV\"],\"capacity\":20,\"setAside\":true}" | jq -r .id)
call POST /v1/projects/$SR/teams "{\"name\":\"QA\",\"members\":[\"$QA_ID\"]}" >/dev/null
expect "team names are unique" "$(status POST /v1/projects/$SR/teams '{"name":"build"}')" 409
expect "a filter that doesn't parse is refused" "$(status PATCH /v1/projects/$SR/teams/$BUILD '{"query":"nonsense ="}')" 400
expect "and one that means something else for each reader" "$(status PATCH /v1/projects/$SR/teams/$BUILD '{"query":"assignee = me"}')" 400
expect "people from outside the workspace can't be on a team" "$(status PATCH /v1/projects/$SR/teams/$BUILD '{"members":["00000000-0000-4000-8000-000000000001"]}')" 400
call POST /v1/projects/$SR/sprints/$SR1/start '{}' >/dev/null
call PATCH /v1/items/$SRT1 '{"status":"done"}' >/dev/null; call PATCH /v1/items/$SRT3 '{"status":"done"}' >/dev/null
sr_item "{\"type\":\"bug\",\"title\":\"Checkout down\",\"storyPoints\":1,\"labels\":[\"production\"],\"sprintId\":\"$SR1\",\"assigneeId\":\"$DEV\",\"status\":\"done\"}" >/dev/null
sr_item "{\"type\":\"task\",\"title\":\"Came in late\",\"storyPoints\":2,\"sprintId\":\"$SR1\"}" >/dev/null
ROWS='[.capacity.rows[] | "\(.planned)/\(.actual)"] | join(" ")'
expect "a team's capacity table: carried over, planned, production bugs and unplanned" "$(sr | jq -r ".report.teams[] | select(.name == \"Build\") | $ROWS")" "0/0 8/5 2/1 4/0"
expect "work no team has is still shown" "$(sr | jq -c '[.report.teams[] | select(.teamId == null) | .name, .plan.points]')" '["No team",2]'
expect "the next sprint's plan starts from what the running one has open" "$(sr $SR2 | jq -c '.report.teams[] | select(.name == "Build") | .last | [.name, .running, .carried, [.items[] | select(.outcome == "open") | .ref]]')" "[\"Sprint 1\",true,3,[\"$SRT2\"]]"
call POST /v1/projects/$SR/sprints/$SR1/complete "{\"moveTo\":\"$SR2\"}" >/dev/null
expect "completing a sprint keeps its report" "$(sr $SR1 | jq -c '[(.kept != null), [.report.teams[] | [.name, .committed, .completed]]]')" '[true,[["Build",8,6],["QA",2,2],["No team",0,0]]]'
call PATCH /v1/items/$SRT1 '{"storyPoints":13}' >/dev/null
expect "later edits don't rewrite it" "$(sr $SR1 | jq -c '.report.teams[0].completed')" 6
expect "the next report starts from what was left" "$(sr $SR2 | jq -c '.report.teams[0] | [.velocity.average, .last.name, [.last.items[] | select(.outcome == "carried") | .ref], [.plan.items[] | [.ref, .kind, .carriedTimes]]]')" "[6,\"Sprint 1\",[\"$SRT2\"],[[\"$SRT2\",\"carryover\",1]]]"
expect "a team can have another capacity for one sprint" "$(call PUT /v1/projects/$SR/sprint-reports/$SR2/teams/$BUILD '{"capacity":10,"notes":"Two days off"}' | jq -c '.report.teams[0] | [.capacity.points, .capacity.source, .notes]')" '[10,"sprint","Two days off"]'
expect "not once the report is kept" "$(status PUT /v1/projects/$SR/sprint-reports/$SR1/teams/$BUILD '{"capacity":10}')" 400
expect "but notes still can change" "$(call PUT /v1/projects/$SR/sprint-reports/$SR1/teams/$BUILD '{"notes":"Bank was down"}' | jq -r '.report.teams[0].notes')" "Bank was down"
expect "a rebuild takes the tickets as they are now" "$(call POST /v1/projects/$SR/sprint-reports/$SR1/rebuild | jq -c '[(.kept != null), (.report.teams | length)]')" "[true,3]"
expect "sections can be hidden and reordered" "$(call PUT /v1/projects/$SR/sprint-reports/settings '{"sections":[{"id":"plan","on":true},{"id":"people","on":false}],"velocityWindow":2}' | jq -c '[.sections[0].id, .sections[1].on, (.sections | length), .velocityWindow, .bugTarget]')" '["plan",false,7,2,10]'
expect "a private project's report stays private" "$(call POST /v1/projects "{\"key\":\"X$SR\",\"name\":\"Private\"}" >/dev/null; TOKEN=$DEV_TOKEN status GET /v1/projects/X$SR/sprint-reports)" "$(TOKEN=$DEV_TOKEN status GET /v1/projects/X$SR)"

# Roadmaps: epics on a timeline, with dates set on them or borrowed from releases and sprints.
RKEY=RM$((n % 1000))
call POST /v1/projects "{\"key\":\"$RKEY\",\"name\":\"Roadmap\",\"access\":\"open\"}" >/dev/null
RREL=$(call POST /v1/projects/$RKEY/releases '{"name":"Spring","targetDate":"2099-04-30"}' | jq -r .id)
E1=$(call POST /v1/projects/$RKEY/items '{"type":"epic","title":"Search","startDate":"2099-02-01","dueDate":"2099-03-31"}' | jq -r .ref)
E2=$(call POST /v1/projects/$RKEY/items "{\"type\":\"epic\",\"title\":\"Checkout\",\"releaseId\":\"$RREL\"}" | jq -r .ref)
E3=$(call POST /v1/projects/$RKEY/items '{"type":"epic","title":"Ideas"}' | jq -r .ref)
call POST /v1/projects/$RKEY/items "{\"type\":\"story\",\"title\":\"Card form\",\"parentRef\":\"$E2\",\"status\":\"done\"}" >/dev/null
call POST /v1/projects/$RKEY/items "{\"type\":\"story\",\"title\":\"Receipt\",\"parentRef\":\"$E2\"}" >/dev/null
call POST /v1/projects/$RKEY/items "{\"type\":\"bug\",\"title\":\"Total rounds wrong\",\"parentRef\":\"$E2\"}" >/dev/null
expect "a start after the due date is refused" "$(status PATCH /v1/items/$E1 '{"startDate":"2099-05-01"}') $(status PATCH /v1/items/$E1 '{"dueDate":"31/03/2099"}')" "400 400"
ROAD=$(call GET "/v1/roadmap?projects=$RKEY")
expect "an epic with dates uses them" "$(echo "$ROAD" | jq -r ".projects[0].epics[] | select(.ref == \"$E1\") | [.start, .end, .startFrom, .endFrom, .health] | join(\" \")")" "2099-02-01 2099-03-31 set set on_track"
expect "an epic without dates ends with its release and counts its work" "$(echo "$ROAD" | jq -r ".projects[0].epics[] | select(.ref == \"$E2\") | [.end, .endFrom, .progress.done, .progress.total, .openBugs] | join(\" \")")" "2099-04-30 release 1 3 1"
expect "an epic with nothing to go on is unscheduled" "$(echo "$ROAD" | jq -r ".projects[0].epics[] | select(.ref == \"$E3\") | [.end // \"none\", .health] | join(\" \")")" "none unscheduled"
expect "the timeline covers whole months and the release" "$(echo "$ROAD" | jq -r '[.from[8:10], .to >= "2099-04-30", (.projects[0].releases[0] | .name, .date)] | join(" ")')" "01 true Spring 2099-04-30"
call PATCH /v1/items/$E1 '{"dueDate":"2000-01-31","startDate":"2000-01-01"}' >/dev/null
expect "an epic past its due date is late, and dates can be cleared" "$(call GET "/v1/roadmap?projects=$RKEY" | jq -r ".projects[0].epics[] | select(.ref == \"$E1\") | .health") $(call PATCH /v1/items/$E1 '{"dueDate":null,"startDate":null}' | jq -r '.due_date // "cleared"')" "late cleared"
expect "a portfolio shows several projects in the order asked" "$(call GET "/v1/roadmap?projects=$RKEY,$KEY" | jq -r '[.projects[].key] | join(" ")')" "$RKEY $KEY"
expect "an unknown project is refused" "$(status GET '/v1/roadmap?projects=NOPE')" 404

# Custom workflows: a project's own statuses, each in one of the five stages.
WKEY=WF$((n % 1000))
call POST /v1/projects "{\"key\":\"$WKEY\",\"name\":\"Workflow\",\"access\":\"open\"}" >/dev/null
expect "a new project starts with the five stages as statuses" "$(call GET /v1/projects/$WKEY/workflow | jq -r '[.[].name] | join(",")')" "Backlog,To do,In progress,In review,Done"
WF=$(call GET /v1/projects/$WKEY/workflow)
NEWWF=$(echo "$WF" | jq -c '[.[] | {id, name, stage}] | .[0:3] + [{"name":"Ready for QA","stage":"in_review"}, {"name":"UAT","stage":"in_review"}] + .[3:]')
expect "members cannot change the workflow" "$(TOKEN=$DEV_TOKEN status PUT /v1/projects/$WKEY/workflow "{\"states\":$NEWWF}")" 403
expect "an admin adds statuses" "$(call PUT /v1/projects/$WKEY/workflow "{\"states\":$NEWWF}" | jq -r '[.[].name] | join(",")')" "Backlog,To do,In progress,Ready for QA,UAT,In review,Done"
WI=$(call POST /v1/projects/$WKEY/items '{"type":"story","title":"Split the bill","state":"ready for qa"}')
WREF=$(echo "$WI" | jq -r .ref)
expect "an item can start in a status, which sets its stage" "$(echo "$WI" | jq -r '[.state, .status] | join(" ")')" "Ready for QA in_review"
expect "moving between statuses of one stage keeps the stage" "$(call PATCH /v1/items/$WREF '{"state":"UAT"}' | jq -r '[.state, .status] | join(" ")')" "UAT in_review"
expect "setting only a stage picks that stage's first status" "$(call PATCH /v1/items/$WREF '{"status":"done"}' | jq -r '[.state, .status] | join(" ")')" "Done done"
expect "an unknown status is refused with the list" "$(curl -s -X PATCH "$API/v1/items/$WREF" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"state":"Shipped"}' | jq -r .message | cut -c1-40)" '"Shipped" is not a status in this projec'
expect "history names the statuses" "$(call GET /v1/items/$WREF | jq -r '.history[-1].changes.state | "\(.from) -> \(.to)"')" "UAT -> Done"
call PATCH /v1/items/$WREF '{"state":"UAT"}' >/dev/null
expect "TQL finds items by status name" "$(call GET "/v1/search?q=$(printf %s "project = $WKEY AND state = uat" | jq -sRr @uri)" | jq .total)" 1
expect "the list filters by status" "$(call GET "/v1/projects/$WKEY/items?state=UAT" | jq length)" 1
UAT=$(call GET /v1/projects/$WKEY/workflow | jq -r '.[] | select(.name == "UAT") | .id')
KEEP=$(call GET /v1/projects/$WKEY/workflow | jq -c '[.[] | select(.name != "UAT") | {id, name, stage}]')
expect "removing a status in use needs a destination" "$(status PUT /v1/projects/$WKEY/workflow "{\"states\":$KEEP}")" 400
call PUT /v1/projects/$WKEY/workflow "{\"states\":$KEEP,\"moves\":{\"$UAT\":\"Ready for QA\"}}" >/dev/null
expect "its items move where you said" "$(call GET /v1/items/$WREF | jq -r .state)" "Ready for QA"
RENAMED=$(call GET /v1/projects/$WKEY/workflow | jq -c '[.[] | {id, name, stage} | if .name == "Ready for QA" then .stage = "in_progress" | .name = "Dev testing" else . end]')
call PUT /v1/projects/$WKEY/workflow "{\"states\":$RENAMED}" >/dev/null
expect "renaming a status and changing its stage carries its items" "$(call GET /v1/items/$WREF | jq -r '[.state, .status] | join(" ")')" "Dev testing in_progress"

# Components: the parts of the product a project is split into, like Jira's.
expect "members cannot add components" "$(TOKEN=$DEV_TOKEN status POST /v1/projects/$WKEY/components '{"name":"Payments"}')" 403
PAY=$(call POST /v1/projects/$WKEY/components "{\"name\":\"  Payments \",\"description\":\"Cards and wallets\",\"leadId\":\"$DEV\"}")
expect "an admin adds a component with a lead" "$(echo "$PAY" | jq -r '[.name, .lead_name, .items] | join(" ")')" "Payments Dev 0"
call POST /v1/projects/$WKEY/components '{"name":"Kiosk"}' >/dev/null
expect "component names are unique in any case" "$(status POST /v1/projects/$WKEY/components '{"name":"PAYMENTS"}')" 409
CI=$(call POST /v1/projects/$WKEY/items '{"type":"bug","title":"Card declined twice","components":["payments","Kiosk","Payments"]}')
CREF=$(echo "$CI" | jq -r .ref)
expect "an item can be in several components, once each" "$(echo "$CI" | jq -r '.components | join(",")')" "Kiosk,Payments"
expect "the component lead gets an item nobody was assigned" "$(echo "$CI" | jq -r .assignee_id)" "$DEV"
expect "an unknown component is refused with the list" "$(curl -s -X PATCH "$API/v1/items/$CREF" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"components":["Loyalty"]}' | jq -r .message)" '"Loyalty" is not a component in this project; use one of: Kiosk, Payments'
expect "changing components is in the history" "$(call PATCH /v1/items/$CREF '{"components":["Kiosk"]}' >/dev/null; call GET /v1/items/$CREF | jq -r '.history[-1].changes.components | "\(.from | join("+")) -> \(.to | join("+"))"')" "Kiosk+Payments -> Kiosk"
expect "the list filters by component" "$(call GET "/v1/projects/$WKEY/items?component=kiosk" | jq length)" 1
expect "TQL finds items by component" "$(call GET "/v1/search?q=$(printf %s "project = $WKEY AND component = KIOSK AND component != payments" | jq -sRr @uri)" | jq .total)" 1
KIOSK=$(call GET /v1/projects/$WKEY/components | jq -r '.[] | select(.name == "Kiosk") | .id')
call PATCH /v1/projects/$WKEY/components/$KIOSK '{"name":"Self-service kiosk"}' >/dev/null
expect "renaming a component keeps its items" "$(call GET /v1/items/$CREF | jq -r '.components | join(",")')" "Self-service kiosk"
expect "removing a component can move its items" "$(call DELETE "/v1/projects/$WKEY/components/$KIOSK?moveTo=payments" | jq -r '[.removed, .items, .movedTo] | join(" ")') $(call GET /v1/items/$CREF | jq -r '.components | join(",")')" "Self-service kiosk 1 Payments Payments"
call POST /v1/projects/$WKEY/components '{"name":"Refunds"}' >/dev/null
call POST /v1/projects/$WKEY/items '{"type":"task","title":"Refund to card","components":["Payments","Refunds"]}' >/dev/null
expect "dashboards break items down by component, counting each item once in the total" "$(call POST /v1/dashboards/preview "{\"widget\":{\"id\":\"c\",\"type\":\"breakdown\",\"title\":\"c\",\"query\":\"project = $WKEY\",\"groupBy\":\"component\"}}" | jq -r '"\([.data.groups[] | "\(.key):\(.n)"] | join(",")) of \(.data.total)"')" "Payments:2,none:1,Refunds:1 of 3"
expect "an empty list takes the item out of every component" "$(call PATCH /v1/items/$CREF '{"components":[]}' | jq -r '.components | length')" 0

# Issue types: each project's own types, based on epic, story, task or bug; subtask types sit under a parent.
expect "a new project starts with the built-in types and Subtask" "$(call GET /v1/projects/$WKEY/issue-types | jq -r '[.[] | "\(.name):\(.base):\(.subtask)"] | join(",")')" "Epic:epic:false,Story:story:false,Task:task:false,Bug:bug:false,Subtask:task:true"
ITTYPES=$(call GET /v1/projects/$WKEY/issue-types | jq -c '[.[] | {id, name, base, subtask}] + [{"name":"QA Subtask","base":"task","subtask":true}, {"name":"Customer Ask","base":"story"}]')
expect "members cannot change issue types" "$(TOKEN=$DEV_TOKEN status PUT /v1/projects/$WKEY/issue-types "{\"types\":$ITTYPES}")" 403
expect "an admin adds issue types" "$(call PUT /v1/projects/$WKEY/issue-types "{\"types\":$ITTYPES}" | jq -r '[.[].name] | join(",")')" "Epic,Story,Task,Bug,Subtask,QA Subtask,Customer Ask"
ITSTORY=$(call POST /v1/projects/$WKEY/items '{"type":"story","title":"Tip the driver"}' | jq -r .ref)
expect "a subtask needs a parent" "$(curl -s -X POST "$API/v1/projects/$WKEY/items" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"issueType":"QA Subtask","title":"Test tips"}' | jq -r .message)" "a QA Subtask needs a parent: give parentRef, such as $WKEY-12"
ITSUBJ=$(call POST /v1/projects/$WKEY/items "{\"issueType\":\"qa subtask\",\"title\":\"Test tips\",\"parentRef\":\"$ITSTORY\"}")
ITSUB=$(echo "$ITSUBJ" | jq -r .ref)
expect "an item takes its base type from its issue type" "$(echo "$ITSUBJ" | jq -r '[.issue_type, .type, .subtask, .parent_ref] | join(" ")')" "QA Subtask task true $ITSTORY"
expect "nothing goes under a subtask" "$(status POST /v1/projects/$WKEY/items "{\"type\":\"task\",\"title\":\"Deeper\",\"parentRef\":\"$ITSUB\"}")" 400
expect "the story lists its subtasks and counts them" "$(call GET /v1/items/$ITSTORY | jq -r '"\([.subtasks[].ref] | join(",")) \(.subtasks_done)/\(.subtasks_total)"')" "$ITSUB 0/1"
call PATCH /v1/items/$ITSUB '{"status":"done"}' >/dev/null
expect "a done subtask counts as done" "$(call GET "/v1/projects/$WKEY/items?issueType=story" | jq -r --arg r "$ITSTORY" '.[] | select(.ref == $r) | "\(.subtasks_done)/\(.subtasks_total)"')" "1/1"
ITLONE=$(call POST /v1/projects/$WKEY/items '{"type":"task","title":"Clean the fryer"}' | jq -r .ref)
expect "an item without a parent can't become a subtask" "$(status PATCH /v1/items/$ITLONE '{"issueType":"Subtask"}')" 400
expect "changing the issue type changes the base type" "$(call PATCH /v1/items/$ITLONE '{"issueType":"Customer Ask"}' | jq -r '[.issue_type, .type] | join(" ")')" "Customer Ask story"
expect "history names the issue types" "$(call GET /v1/items/$ITLONE | jq -r '.history[-1].changes | "\(.issue_type.from) -> \(.issue_type.to), \(.type.from) -> \(.type.to)"')" "Task -> Customer Ask, task -> story"
expect "TQL finds items by issue type and subtask" "$(call GET "/v1/search?q=$(printf %s "project = $WKEY AND issuetype = \"qa subtask\"" | jq -sRr @uri)" | jq .total) $(call GET "/v1/search?q=$(printf %s "project = $WKEY AND subtask = true" | jq -sRr @uri)" | jq .total)" "1 1"
expect "the list can leave subtasks out" "$(call GET "/v1/projects/$WKEY/items?subtasks=false" | jq --arg r "$ITSUB" '[.[] | select(.ref == $r)] | length')" 0
ITQA=$(call GET /v1/projects/$WKEY/issue-types | jq -r '.[] | select(.name == "QA Subtask") | .id')
ITKEEP=$(call GET /v1/projects/$WKEY/issue-types | jq -c '[.[] | select(.name != "QA Subtask") | {id, name, base, subtask}]')
expect "removing an issue type in use needs a destination" "$(status PUT /v1/projects/$WKEY/issue-types "{\"types\":$ITKEEP}")" 400
call PUT /v1/projects/$WKEY/issue-types "{\"types\":$ITKEEP,\"moves\":{\"$ITQA\":\"Subtask\"}}" >/dev/null
expect "its items move where you said" "$(call GET /v1/items/$ITSUB | jq -r .issue_type)" "Subtask"
ITNOBUG=$(call GET /v1/projects/$WKEY/issue-types | jq -c '[.[] | select(.base != "bug") | {id, name, base, subtask}]')
expect "every base keeps a plain type" "$(curl -s -X PUT "$API/v1/projects/$WKEY/issue-types" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d "{\"types\":$ITNOBUG}" | jq -r .message)" "keep at least one bug type that isn't a subtask"

# Boards: several per project, each with its own filter and columns of statuses.
BDSTATES=$(call GET /v1/projects/$WKEY/workflow | jq -r '[.[].name] | join(",")')
expect "a project starts with one board, one column per status" "$(call GET /v1/projects/$WKEY/boards | jq -r '[.[] | "\(.name):\(.custom):\([.columns[].name] | join(","))"] | join(";")')" "$WKEY board:false:$BDSTATES"
BDFIRST=$(echo "$BDSTATES" | cut -d, -f1); BDLAST=$(echo "$BDSTATES" | awk -F, '{print $NF}')
BDBODY="{\"name\":\"QA board\",\"query\":\"type = bug OR subtask = true\",\"columns\":[{\"name\":\"Waiting\",\"states\":[\"$BDFIRST\"]},{\"name\":\"Shipped\",\"states\":[\"$BDLAST\"]}]}"
expect "members cannot add boards" "$(TOKEN=$DEV_TOKEN status POST /v1/projects/$WKEY/boards "$BDBODY")" 403
BDQA=$(call POST /v1/projects/$WKEY/boards "$BDBODY")
expect "an admin adds a board with its own columns" "$(echo "$BDQA" | jq -r '"\(.custom) \([.columns[] | "\(.name)=\([.states[].name] | join("+"))"] | join(","))"')" "true Waiting=$BDFIRST,Shipped=$BDLAST"
expect "statuses in no column are listed as unmapped" "$(echo "$BDQA" | jq '.unmapped | length')" "$(( $(echo "$BDSTATES" | tr ',' '\n' | wc -l) - 2 ))"
expect "the filter lets in subtasks but not stories" "$(echo "$BDQA" | jq -r --arg s "$ITSUB" --arg t "$ITSTORY" '"\(.refs | index($s) != null) \(.refs | index($t) != null)"')" "true false"
expect "a board can be read by name, any case" "$(call GET "/v1/projects/$WKEY/boards/qa%20board" | jq -r .name)" "QA board"
expect "a status goes in one column" "$(status PATCH "/v1/projects/$WKEY/boards/QA%20board" "{\"columns\":[{\"name\":\"A\",\"states\":[\"$BDFIRST\"]},{\"name\":\"B\",\"states\":[\"$BDFIRST\"]}]}")" 400
expect "a bad filter is refused and says why" "$(curl -s -X PATCH "$API/v1/projects/$WKEY/boards/QA%20board" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"query":"type = = bug"}' | jq -r '.message | startswith("board filter:")')" true
expect "board names are unique in a project" "$(status POST /v1/projects/$WKEY/boards '{"name":"qa BOARD"}')" 409
call PATCH "/v1/projects/$WKEY/boards/QA%20board" '{"position":0}' >/dev/null
expect "a board can move to the front of the list" "$(call GET /v1/projects/$WKEY/boards | jq -r '[.[].name] | join(",")')" "QA board,$WKEY board"
expect "columns can go back to one per status" "$(call PATCH "/v1/projects/$WKEY/boards/QA%20board" '{"columns":null}' | jq -r '"\(.custom) \(.columns | length)"')" "false $(echo "$BDSTATES" | tr ',' '\n' | wc -l)"
expect "a board can be removed" "$(call DELETE "/v1/projects/$WKEY/boards/QA%20board" | jq -r .removed)" "QA board"
expect "a project keeps at least one board" "$(status DELETE "/v1/projects/$WKEY/boards/$WKEY%20board")" 400

# Failure triage: failures grouped by likely cause, one bug per group.
T3=$(call POST /v1/projects/$KEY/cases '{"title":"Pay with a saved card","steps":[{"action":"Pay with the saved Visa","expected":"Order confirmed"}]}' | jq -r .ref)
TRUN=$(call POST /v1/projects/$KEY/runs "{\"name\":\"Nightly\",\"caseRefs\":[\"$T1\",\"$T2\",\"$T3\"],\"releaseId\":\"$REL\"}" | jq -r .ref)
call POST /v1/runs/$TRUN/results "{\"caseRef\":\"$T1\",\"status\":\"failed\",\"message\":\"connect ECONNREFUSED 10.0.0.5:5432\"}" >/dev/null
call POST /v1/runs/$TRUN/results "{\"caseRef\":\"$T2\",\"status\":\"failed\",\"message\":\"Expected status 200 but got 500 for order 17\"}" >/dev/null
call POST /v1/runs/$TRUN/results "{\"caseRef\":\"$T3\",\"status\":\"failed\",\"message\":\"Expected status 200 but got 500 for order 18\"}" >/dev/null
expect "viewers cannot triage" "$(TOKEN=$VIEWER_TOKEN status POST /v1/runs/$TRUN/triage '{}')" 403
TRIAGE=$(call POST /v1/runs/$TRUN/triage '{}')
expect "failures group by cause" "$(echo "$TRIAGE" | jq -r '[.groups[] | "\(.cause):\(.results|length)"] | join(" ")')" "product_bug:2 environment:1"
FILED=$(TOKEN=$DEV_TOKEN call POST /v1/runs/$TRUN/triage/groups/1/file '{}')
expect "a group is filed as one bug on the story" "$(echo "$FILED" | jq -r '[.filed.type, .filed.parent_ref] | join(" ")')" "bug $SREF"
expect "a group cannot be filed twice" "$(status POST /v1/runs/$TRUN/triage/groups/1/file '{}')" 409
expect "the environment group is filed as a task" "$(call POST /v1/runs/$TRUN/triage/groups/2/file '{}' | jq -r .filed.type)" task
expect "triaging again keeps what was filed" "$(call POST /v1/runs/$TRUN/triage '{}' | jq -r '.groups[0].filedRef')" "$(echo "$FILED" | jq -r .filed.ref)"
expect "the run list shows it was triaged" "$(call GET /v1/projects/$KEY/runs | jq -r ".[] | select(.ref == \"$TRUN\") | [.failed, .triaged] | join(\" \")")" "3 true"

# Test picks: which tests to run for a change.
PICKS=$(TOKEN=$AGENT_TOKEN WS= call POST /v1/projects/$KEY/test-picks '{"files":["e2e/checkout.spec.ts","docs/readme.md"]}')
expect "a changed test file picks its tests" "$(echo "$PICKS" | jq -r '[.picks[].ref] | sort | join(" ")')" "$(printf '%s\n' "$T1" "$T2" | sort | paste -sd ' ')"
expect "files no test relates to are listed" "$(echo "$PICKS" | jq -r '.unmatchedFiles | join(",")')" "docs/readme.md"
# CI asks for picks at the commit it uploaded results for; Trace keeps the commit's files.
call POST /v1/projects/$KEY/test-picks '{"files":["src/payments/charge.ts"],"commit":"abc123"}' >/dev/null
PUSH="{\"ref\":\"refs/heads/main\",\"repository\":{\"full_name\":\"acme/shop\"},\"commits\":[{\"id\":\"def4567\",\"message\":\"$SREF: charge saved cards\",\"url\":\"https://github.com/acme/shop/commit/def4567\",\"author\":{\"username\":\"ann\"},\"added\":[],\"modified\":[\"src/payments/charge.ts\"],\"removed\":[]}]}"
PSIG="sha256=$(printf '%s' "$PUSH" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')"
curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: push' -H "x-hub-signature-256: $PSIG" -d "$PUSH" >/dev/null
LEARNED=$(call POST /v1/projects/$KEY/test-picks '{"files":["src/payments/charge.ts"]}')
expect "history picks the test that failed after this file changed" "$(echo "$LEARNED" | jq -r '.picks[0].ref')" "$T2"
expect "each pick says why" "$(echo "$LEARNED" | jq -r '.picks[0].reasons | map(select(test("changed with '"$SREF"'|failed once after"))) | length')" 2
expect "viewers cannot ask for picks" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/test-picks '{"files":["a.ts"]}')" 403

# Commits that name no item wait for a person to link them, with suggestions.
SBRANCH="feature/$(echo "$SREF" | tr 'A-Z' 'a-z')-saved-cards"
UPUSH="{\"ref\":\"refs/heads/$SBRANCH\",\"repository\":{\"full_name\":\"acme/shop\"},\"commits\":[{\"id\":\"fed9876$n\",\"message\":\"use the saved card token when charging\",\"url\":\"https://github.com/acme/shop/commit/fed9876\",\"author\":{\"username\":\"ann\"},\"added\":[],\"modified\":[\"src/payments/charge.ts\"],\"removed\":[]},{\"id\":\"bee1234$n\",\"message\":\"Merge branch main\",\"url\":\"https://github.com/acme/shop/commit/bee1234\",\"author\":{\"username\":\"ann\"},\"added\":[],\"modified\":[],\"removed\":[]}]}"
USIG="sha256=$(printf '%s' "$UPUSH" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')"
# The branch names the item, so the branch links (Development panel); the commit itself names none.
expect "a commit naming no item is kept, merges are not, its branch links" "$(curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: push' -H "x-hub-signature-256: $USIG" -d "$UPUSH" | jq -r '[.linked, .unlinked] | join(" ")')" "1 1"
expect "the branch shows on the item" "$(call GET /v1/items/$SREF | jq -r "[.links[] | select(.kind == \"branch\" and .title == \"$SBRANCH\")] | length")" 1
UNL=$(call GET /v1/projects/$KEY/unlinked-commits)
UID1=$(echo "$UNL" | jq -r ".commits[] | select(.sha == \"fed9876$n\") | .id")
expect "the branch and shared files suggest the item, with reasons" "$(echo "$UNL" | jq -r ".commits[] | select(.id == \"$UID1\") | .suggestions[0] | [.ref, .confidence, (.reasons | length >= 2)] | join(\" \")")" "$SREF high true"
expect "the item's Development panel suggests it, with reasons" "$(call GET /v1/items/$SREF/suggested-commits | jq -r ".commits[] | select(.id == \"$UID1\") | [.confidence, (.reasons | length >= 2)] | join(\" \")")" "high true"
expect "viewers cannot link commits" "$(TOKEN=$VIEWER_TOKEN status POST /v1/unlinked-commits/$UID1/link "{\"ref\":\"$SREF\"}")" 403
expect "a member links it by hand" "$(TOKEN=$DEV_TOKEN call POST /v1/unlinked-commits/$UID1/link "{\"ref\":\"$SREF\",\"via\":\"rules\"}" | jq -r .linkedTo)" "$SREF"
expect "it shows on the item like any GitHub link" "$(call GET /v1/items/$SREF | jq -r "[.links[] | select(.url == \"https://github.com/acme/shop/commit/fed9876\")] | length")" 1
expect "a linked commit cannot be linked again" "$(status POST /v1/unlinked-commits/$UID1/link "{\"ref\":\"$SREF\"}")" 409
expect "it leaves the open list" "$(call GET /v1/projects/$KEY/unlinked-commits | jq -r "[.commits[] | select(.id == \"$UID1\")] | length")" 0
CODE=$(call POST /v1/items/$SREF/code-summary '{}')
expect "the code summary rates payments with no test change as risky" "$(echo "$CODE" | jq -r '[.level, (.risks[0].title), .aiWritten, (.counts.files >= 1)] | join(" | ")')" "high | Touches payments | false | true"
expect "the summary is kept" "$(call GET /v1/items/$SREF/code-summary | jq -r '.outdated')" false

# Connect a repository from Trace, against scripts/fake-github.mjs (API run with TRACE_GITHUB_API_URL=http://localhost:4070).
GH_SITE=${GITHUB_SITE:-http://localhost:4070}
if curl -fs -o /dev/null -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/shop"; then
  curl -fs -X POST "$GH_SITE/__reset" >/dev/null
  expect "viewers cannot connect a repository" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/repositories '{"repo":"acme/shop","token":"fake-github-token"}')" 403
  expect "a token without webhook access is explained" "$(curl -s -X POST "$API/v1/projects/$KEY/repositories" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"repo":"acme/shop","token":"fake-github-readonly"}' | jq -r '.message | if test("Webhooks: Read and write") then "explained" else . end')" explained
  REPO=$(call POST /v1/projects/$KEY/repositories '{"repo":"https://github.com/acme/shop.git","token":"fake-github-token"}')
  expect "connecting makes the webhook, and its first ping arrives" "$(echo "$REPO" | jq -r '[.repo, .health, .lastEvent] | join(" ")')" "acme/shop healthy ping"
  expect "the webhook has every event the Development panel reads" "$(curl -fs -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/shop/hooks" | jq -r '.[0].events | sort | join(",")')" "create,delete,deployment_status,pull_request,push,workflow_run"
  RID=$(echo "$REPO" | jq -r .id)
  curl -fs -X POST "$GH_SITE/__deliver" -H 'content-type: application/json' -d "{\"repo\":\"acme/shop\",\"event\":\"push\",\"payload\":{\"ref\":\"refs/heads/main\",\"commits\":[{\"id\":\"c0ffee1$n\",\"url\":\"https://github.com/acme/shop/commit/c0ffee1\",\"message\":\"$SREF keep the card on file\",\"author\":{\"username\":\"ann\"},\"modified\":[\"src/cards.ts\"]}]}}" >/dev/null
  expect "a commit naming the item links by itself" "$(call GET /v1/items/$SREF | jq -r '[.links[] | select(.url == "https://github.com/acme/shop/commit/c0ffee1")] | length')" 1
  curl -fs -X POST "$GH_SITE/__deliver" -H 'content-type: application/json' -d "{\"repo\":\"acme/shop\",\"event\":\"push\",\"payload\":{\"ref\":\"refs/heads/main\",\"commits\":[{\"id\":\"j1ra$n\",\"url\":\"https://github.com/acme/shop/commit/j1ra\",\"message\":\"SHOP-2 card errors\",\"author\":{\"username\":\"ann\"}}]}}" >/dev/null
  expect "a commit naming a Jira key links to the item imported from it" "$(call GET /v1/items/$IKEY-2 | jq -r '[.links[] | select(.url == "https://github.com/acme/shop/commit/j1ra")] | length')" 1
  expect "the repository shows its last delivery" "$(call GET /v1/projects/$KEY/repositories | jq -r '.repositories[0] | [.health, .lastEvent] | join(" ")')" "healthy push"
  call POST /v1/projects/$KEY/repositories/$RID/backfill '{"days":30}' >/dev/null
  for _ in $(seq 1 40); do [ "$(call GET /v1/projects/$KEY/repositories | jq -r '.repositories[0].backfill.state')" = running ] || break; sleep 0.25; done
  expect "past pull requests, branches and commits come in, Jira keys included" "$(call GET /v1/projects/$KEY/repositories | jq -r '.repositories[0].backfill.state') $(call GET /v1/items/$IKEY-1 | jq -r '[.links[] | select(.kind == "pull_request") | .state] | join(",")') $(call GET /v1/items/$IKEY-2 | jq -r '[.links[] | select(.url | test("b4cf111|SHOP-2-cards")) | .kind] | sort | join(",")')" "done merged branch,commit"
  expect "connecting again reuses the webhook" "$(call POST /v1/projects/$KEY/repositories '{"repo":"acme/shop","token":"fake-github-token"}' >/dev/null; curl -fs -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/shop/hooks" | jq length)" 1
  HID=$(curl -fs -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/shop/hooks" | jq -r '.[0].id')
  curl -fs -X DELETE -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/shop/hooks/$HID" >/dev/null
  expect "a webhook removed in GitHub shows as missing" "$(call POST /v1/projects/$KEY/repositories/$RID/check | jq -r .health)" missing
  expect "an organization link is read as an organization" "$(curl -s -X POST "$API/v1/projects/$KEY/repositories" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"repo":"https://github.com/orgs/acme","token":"fake-github-readonly"}' | jq -r '[.pickRepos, (.message | test("organization webhooks"))] | join(" ")')" "true true"
  expect "without org rights, the repositories it admins are offered" "$(call POST /v1/projects/$KEY/repositories/browse '{"owner":"acme","token":"fake-github-readonly"}' | jq -r '[.repositories[] | select(.admin) | .fullName] | join(",")')" "acme/api"
  expect "an SSO organization gives the link to authorize the token" "$(curl -s -X POST "$API/v1/projects/$KEY/repositories" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"repo":"secure","token":"fake-github-token"}' | jq -r '[(.ssoUrl | startswith("https://github.com/orgs/secure/sso")), (.message | test("single sign-on"))] | join(" ")')" "true true"
  ORG=$(call POST /v1/projects/$KEY/repositories '{"repo":"acme","token":"fake-github-token"}')
  expect "an organization webhook covers its repositories" "$(echo "$ORG" | jq -r '[.kind, .health] | join(" ")') $(curl -fs -X POST "$GH_SITE/__deliver" -H 'content-type: application/json' -d '{"repo":"acme/api","event":"push","payload":{"ref":"refs/heads/main","commits":[]}}' | jq .delivered) $(call GET /v1/projects/$KEY/repositories | jq -r '.repositories[] | select(.kind == "org") | .lastEvent')" "org healthy 1 push"
  call DELETE /v1/projects/$KEY/repositories/$(echo "$ORG" | jq -r .id) >/dev/null
  if [ "$(call GET /v1/projects/$KEY/repositories | jq -r .tunnel.state)" = ready ]; then # API run with TRACE_TUNNEL_METRICS at the stand-in
    curl -fs -X POST "$GH_SITE/__tunnel" -H 'content-type: application/json' -d '{"hostname":"trace-first.trycloudflare.com"}' >/dev/null
    expect "Trace's tunnel address is offered" "$(call GET /v1/projects/$KEY/repositories | jq -r .tunnel.url)" "https://trace-first.trycloudflare.com"
    TUN=$(call POST /v1/projects/$KEY/repositories '{"repo":"acme/core","token":"fake-github-token","baseUrl":"https://trace-first.trycloudflare.com"}' | jq -r .id)
    curl -fs -X POST "$GH_SITE/__tunnel" -H 'content-type: application/json' -d '{"hostname":"trace-second.trycloudflare.com"}' >/dev/null
    expect "webhooks follow the tunnel to its new address" "$(call GET /v1/projects/$KEY/repositories | jq -r '.repositories[] | select(.repo == "acme/core") | .webhookUrl | split("/")[2]') $(curl -fs -H 'authorization: Bearer fake-github-token' "$GH_SITE/repos/acme/core/hooks" | jq -r '.[0].config.url | split("/")[2]')" "trace-second.trycloudflare.com trace-second.trycloudflare.com"
    call DELETE /v1/projects/$KEY/repositories/$TUN >/dev/null
  fi
  expect "disconnecting forgets the repository" "$(call DELETE /v1/projects/$KEY/repositories/$RID | jq -r .ok) $(call GET /v1/projects/$KEY/repositories | jq '.repositories | length')" "true 0"
fi

# Coverage gaps and the release brief.
REFUND=$(call POST /v1/projects/$KEY/items "{\"type\":\"story\",\"title\":\"Refunds\",\"releaseId\":\"$REL\",\"criteria\":[\"A refund goes back to the card\"]}" | jq -r .ref)
call POST /v1/projects/$KEY/items '{"type":"story","title":"Gift cards"}' >/dev/null
GAPS=$(call GET "/v1/projects/$KEY/coverage-gaps?releaseId=$REL")
expect "gaps list criteria with no test" "$(echo "$GAPS" | jq -r '.uncoveredStories[] | "\(.ref): \(.criteria[0].text)"')" "$REFUND: A refund goes back to the card"
expect "gaps list changed code no test relates to" "$(echo "$GAPS" | jq -r '.untestedCode[0].area')" "src/payments"
expect "stories without criteria are listed" "$(call GET /v1/projects/$KEY/coverage-gaps | jq -r '.storiesWithoutCriteria[].title')" "Gift cards"
expect "viewers cannot write a brief" "$(TOKEN=$VIEWER_TOKEN status POST /v1/releases/$REL/brief '{}')" 403
BRIEF=$(call POST /v1/releases/$REL/brief '{}')
expect "the brief follows the readiness verdict" "$(echo "$BRIEF" | jq -r '[.verdict, (.mustFix | index("'"$T2"'") != null), .aiWritten] | join(" ")')" "no-go true false"
expect "the brief is ready to paste" "$(echo "$BRIEF" | jq -r '.markdown' | head -1)" "**Release 1.0: NO-GO ($(echo "$BRIEF" | jq -r .score)/100)**"
expect "the latest brief can be read back" "$(TOKEN=$VIEWER_TOKEN call GET /v1/releases/$REL/brief | jq -r .headline)" "$(echo "$BRIEF" | jq -r .headline)"

# Custom dashboards.
WIDGETS="[{\"id\":\"b\",\"type\":\"count\",\"title\":\"Open bugs\",\"query\":\"project = $KEY AND type = bug AND status != done\",\"tone\":\"critical\"},
  {\"id\":\"s\",\"type\":\"breakdown\",\"title\":\"By type\",\"query\":\"project = $KEY\",\"groupBy\":\"type\"},
  {\"id\":\"t\",\"type\":\"trend\",\"title\":\"Open\",\"query\":\"project = $KEY\",\"days\":7},
  {\"id\":\"l\",\"type\":\"list\",\"title\":\"Stories\",\"query\":\"project = $KEY AND type = story ORDER BY key\",\"limit\":2},
  {\"id\":\"r\",\"type\":\"runs\",\"title\":\"Runs\",\"project\":\"$KEY\"},
  {\"id\":\"g\",\"type\":\"readiness\",\"title\":\"Release\",\"releaseId\":\"$REL\"}]"
DASH=$(call POST /v1/dashboards "{\"name\":\"Smoke $n\",\"shared\":true,\"widgets\":$WIDGETS}")
DASH_ID=$(echo "$DASH" | jq -r .id)
expect "a dashboard renders every widget" "$(echo "$DASH" | jq -r '[.widgets[] | select(.data) | .type] | join(",")')" "count,breakdown,trend,list,runs,readiness"
expect "counts follow the query" "$(echo "$DASH" | jq -r '.widgets[0].data.count')" "$(call GET "/v1/search?q=$(jq -rn --arg q "project = $KEY AND type = bug AND status != done" '$q|@uri')" | jq -r .total)"
expect "a trend has one point per day ending with today's open count" "$(echo "$DASH" | jq -r '.widgets[2].data.points | "\(length) \(.[-1].open)"')" "7 $(call GET "/v1/search?q=$(jq -rn --arg q "project = $KEY AND status != done" '$q|@uri')" | jq -r .total)"
expect "the readiness widget matches the release" "$(echo "$DASH" | jq -r '.widgets[5].data.verdict')" "no-go"
expect "bad TQL is refused when saving" "$(status POST /v1/dashboards '{"name":"bad","widgets":[{"id":"a","type":"count","title":"x","query":"status = nope"}]}')" 400
expect "unknown widget types are refused" "$(status POST /v1/dashboards '{"name":"bad","widgets":[{"id":"a","type":"pie","title":"x","query":""}]}')" 400
expect "a shared dashboard is visible to viewers" "$(TOKEN=$VIEWER_TOKEN call GET /v1/dashboards/$DASH_ID | jq -r '[.name, .canEdit] | join(" ")')" "Smoke $n false"
expect "viewers cannot change it" "$(TOKEN=$VIEWER_TOKEN status PUT /v1/dashboards/$DASH_ID '{"name":"x","widgets":[]}')" 403
expect "the preview reads one widget" "$(call POST /v1/dashboards/preview "{\"widget\":{\"id\":\"p\",\"type\":\"count\",\"title\":\"p\",\"query\":\"project = $KEY\"}}" | jq -r '.data.count > 0')" true
expect "the owner can delete it" "$(status DELETE /v1/dashboards/$DASH_ID)" 200

# Google and Microsoft sign-in, the "require SSO" policy, and the audit log. Runs when
# the API has providers set up; CI points them at scripts/fake-oidc.mjs.
JAR=$(mktemp) # the cookies of the browser that signs in
exchange() { # exchange BACK [CURL_ARGS] -> the session for the code in the address the browser was sent to
  local code=${1#*sso_code=}
  curl -s "$API/v1/auth/sso/exchange" -H 'content-type: application/json' -d "{\"code\":\"${code%%&*}\"}" "${@:2}"
}
sso_back() { # sso_back PROVIDER EMAIL [AUTHORIZE_EXTRA] -> where the API finally sends the browser
  local loc cb
  loc=$(curl -s -b "$JAR" -c "$JAR" -o /dev/null -w '%{redirect_url}' "$API/v1/auth/sso/$1/start?hint=$2")
  cb=$(curl -s -o /dev/null -w '%{redirect_url}' "$loc&auto=1${3:-}")
  # The callback is on PUBLIC_URL; call the API directly with the same path and query.
  curl -s -o /dev/null -w '%{redirect_url}' "$API/v1/auth/sso/$1/callback?${cb#*\?}"
}
if [ "$(TOKEN= WS= call GET /v1/auth/sso | jq -r '[.providers[].id] | join(",") | startswith("google,microsoft")')" = true ]; then
  SSO_EMAIL="sso$n@example.com"
  call POST /v1/members "{\"email\":\"$SSO_EMAIL\",\"name\":\"Sam\",\"role\":\"member\"}" >/dev/null
  BACK=$(sso_back google "$SSO_EMAIL")
  expect "Google sends the browser back with a one-time code" "$(echo "$BACK" | grep -c 'sso_code=')" 1
  expect "another browser can't use it" "$(exchange "$BACK" | jq -r .statusCode)" 401
  SSO_SESSION=$(exchange "$BACK" -b "$JAR")
  SSO_TOKEN=$(echo "$SSO_SESSION" | jq -r .token)
  expect "an invited person signs in with Google to their account" "$(echo "$SSO_SESSION" | jq -r '[.account.email, (.workspaces[] | select(.id == "'"$WS"'") | .role)] | join(" ")')" "$SSO_EMAIL member"
  expect "the code works once" "$(exchange "$BACK" -b "$JAR" | jq -r .statusCode)" 401
  expect "the session says how they signed in" "$(TOKEN=$SSO_TOKEN WS= call GET /v1/me | jq -r .authMethod)" google
  expect "an unconfirmed Microsoft email is refused" "$(sso_back microsoft "$SSO_EMAIL" '&edov=0' | grep -c 'sso_error=Microsoft')" 1
  expect "a made-up state is refused" "$(curl -s -o /dev/null -w '%{redirect_url}' "$API/v1/auth/sso/google/callback?code=x&state=forged" | grep -c 'sso_error=')" 1

  # Someone makes an account with another person's email before that person comes.
  BOSS=boss$n@example.com
  BI=$(TOKEN=$RT WS=$RW call POST /v1/members "{\"email\":\"$BOSS\",\"name\":\"Boss\"}" | jq -r .inviteToken)
  FAKE=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$BI\",\"password\":\"not the real boss\"}" | jq -r .token)
  FAKE_CI=$(TOKEN=$FAKE WS= call POST /v1/tokens '{"name":"keep","kind":"personal"}' | jq -r .token)
  expect "such an account isn't added without asking" "$(status POST /v1/members "{\"email\":\"$BOSS\",\"name\":\"Boss\"}")" 409
  BACK=$(sso_back google "$BOSS")
  expect "the first Google sign-in tells its owner the old password ended" "$(echo "$BACK" | grep -c 'sso_password_ended=1')" 1
  expect "they are in" "$(exchange "$BACK" -b "$JAR" | jq -r .account.email)" "$BOSS"
  expect "whoever made it is out" "$(login_as "$BOSS" "not the real boss") $(TOKEN=$FAKE WS= status GET /v1/me) $(TOKEN=$FAKE_CI WS= status GET /v1/me)" "401 401 401"
  expect "and can't get a new link" "$(TOKEN=$RT WS=$RW status POST "/v1/members/$(TOKEN=$RT WS=$RW call GET /v1/members | jq -r --arg e "$BOSS" '.[] | select(.email == $e) | .id')/link")" 400
  expect "the real one is added without asking" "$(call POST /v1/members "{\"email\":\"$BOSS\",\"name\":\"Boss\"}" | jq -r .invited)" false
  call DELETE "/v1/members/$(uid "$BOSS")" >/dev/null
  expect "later sign-ins end nothing" "$(sso_back google "$BOSS" | grep -c sso_password_ended || true)" 0

  expect "an owner who signed in with a password cannot turn on the requirement" "$(status PUT /v1/workspace/sso '{"required":true}')" 403
  SSO_MEMBER=$(call GET /v1/members | jq -r '.[] | select(.email == "'"$SSO_EMAIL"'") | .id')
  call PATCH /v1/members/$SSO_MEMBER '{"role":"owner"}' >/dev/null
  expect "an owner who signed in with Google can" "$(TOKEN=$SSO_TOKEN call PUT /v1/workspace/sso '{"required":true}' | jq -r .ssoRequired)" true
  expect "password sessions are then shut out" "$(status GET /v1/projects/$KEY)" 403
  expect "Google sessions still work" "$(TOKEN=$SSO_TOKEN status GET /v1/projects/$KEY)" 200
  TOKEN=$SSO_TOKEN call PUT /v1/workspace/sso '{"required":false}' >/dev/null
  expect "turning it off lets password sessions back in" "$(status GET /v1/projects/$KEY)" 200
fi
# SAML sign-in. Runs when the API has it set up; CI points it at scripts/fake-saml.mjs.
saml_post() { curl -s -o /dev/null -w '%{redirect_url}' "$API/v1/auth/sso/saml/callback" --data-urlencode "SAMLResponse=$1" ${2:+--data-urlencode "RelayState=$2"}; }
saml_answer() { grep -o 'name="SAMLResponse" value="[^"]*"' | sed 's/.*value="//; s/"$//'; }
saml_response() { # saml_response EMAIL [EXTRA] -> the provider's signed answer to a new request
  curl -s "$(curl -s -b "$JAR" -c "$JAR" -o /dev/null -w '%{redirect_url}' "$API/v1/auth/sso/saml/start")&auto=1&email=$1${2:-}" | saml_answer
}
saml_refused() { saml_post "$(saml_response "$SAML_EMAIL" "$1")" trace | grep -c 'sso_error='; }
SAML_ON=$(TOKEN= WS= call GET /v1/auth/sso | jq -r '[.providers[].id] | index("saml") != null')
[ -z "${SSO_SAML_URL:-}" ] || expect "SAML sign-in is offered when it is set up" "$SAML_ON" true
if [ "$SAML_ON" = true ]; then
  SAML_EMAIL="saml$n@example.com"
  call POST /v1/members "{\"email\":\"$SAML_EMAIL\",\"name\":\"Ines\",\"role\":\"member\"}" >/dev/null
  SAML_ONE=$(saml_response "$SAML_EMAIL")
  BACK=$(saml_post "$SAML_ONE" trace)
  expect "another browser can't use a SAML sign-in" "$(exchange "$BACK" | jq -r .statusCode)" 401
  SAML_SESSION=$(exchange "$BACK" -b "$JAR")
  SAML_TOKEN=$(echo "$SAML_SESSION" | jq -r .token)
  expect "an invited person signs in with SAML to their account" "$(echo "$SAML_SESSION" | jq -r '[.account.email, (.workspaces[] | select(.id == "'"$WS"'") | .role)] | join(" ")')" "$SAML_EMAIL member"
  expect "a SAML answer works once" "$(saml_post "$SAML_ONE" trace | grep -c 'sso_error=')" 1
  for bad in unsigned forged changed audience expired issuer request; do
    expect "a SAML answer that is wrong is refused ($bad)" "$(saml_refused "&bad=$bad")" 1
  done
  expect "a signed response works as well as a signed assertion" "$(saml_post "$(saml_response "$SAML_EMAIL" '&sign=response')" trace | grep -c 'sso_code=')" 1
  SAML_TILE=$(curl -s "${SAML_PROVIDER:-http://localhost:4080}/app?email=$SAML_EMAIL&acs=$API/v1/auth/sso/saml/callback" | saml_answer)
  expect "opening Trace from the provider's apps starts a sign-in, and is not one itself" "$(saml_post "$SAML_TILE" | grep -c 'SAMLRequest=') $(saml_post "$SAML_TILE" trace | grep -c 'sso_error=')" "1 1"
  expect "the server's SAML metadata names where answers go" "$(curl -s "$API/v1/auth/sso/saml/metadata" | grep -c '/v1/auth/sso/saml/callback')" 1
  call PATCH "/v1/members/$(call GET /v1/members | jq -r '.[] | select(.email == "'"$SAML_EMAIL"'") | .id')" '{"role":"owner"}' >/dev/null
  TOKEN=$SAML_TOKEN call PUT /v1/workspace/sso '{"required":true}' >/dev/null
  expect "requiring single sign-on lets SAML in and keeps passwords out" "$(TOKEN=$SAML_TOKEN status GET /v1/projects/$KEY) $(status GET /v1/projects/$KEY)" "200 403"
  expect "and CI uploads with a password's token are refused too" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$INGEST/v1/projects/$KEY/junit" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: application/xml' --data '<testsuites/>' | grep -c '^40[34]$')" 1
  TOKEN=$SAML_TOKEN call PUT /v1/workspace/sso '{"required":false}' >/dev/null
fi
# A release's own page, as in Jira: stage, section, approvers, related work, summary and history.
RP1=$(call POST /v1/projects/$KEY/releases '{"name":"Page 1"}' | jq -r .id); RP2=$(call POST /v1/projects/$KEY/releases '{"name":"Page 2"}' | jq -r .id)
RI1=$(call POST /v1/projects/$KEY/items "{\"type\":\"story\",\"title\":\"Ship it\",\"status\":\"done\",\"releaseId\":\"$RP1\",\"assigneeId\":\"$DEV\"}" | jq -r .ref)
RI2=$(call POST /v1/projects/$KEY/items '{"type":"task","title":"Not yet"}' | jq -r .ref)
call PATCH /v1/items/$RI2 "{\"releaseId\":\"$RP1\"}" >/dev/null
call PATCH /v1/projects/$KEY/releases/$RP1 "{\"stage\":\"testing\",\"sectionTitle\":\"Scope\",\"sectionBody\":\"See $RI1\"}" >/dev/null
RPAGE=$(call GET /v1/releases/$RP1)
expect "a release's page has its stage, section, contributors and progress" "$(echo "$RPAGE" | jq -r '[.stage, .section.title, .refs[0].ref, .contributors[0].name, .progress.done, .progress.total] | join(" ")')" "testing Scope $RI1 Dev 1 2"
expect "an approver is asked, and only they can answer" "$(call POST /v1/releases/$RP1/approvers "{\"userId\":\"$DEV\"}" | jq -r '.[0].status') $(status PUT /v1/releases/$RP1/approval '{"status":"approved"}')" "pending 400"
expect "an agent cannot approve" "$(TOKEN=$AGENT_TOKEN WS= status PUT /v1/releases/$RP1/approval '{"status":"approved"}')" 400
expect "the approver declines with a note" "$(TOKEN=$DEV_TOKEN call PUT /v1/releases/$RP1/approval '{"status":"declined","note":"One item left"}' | jq -r '.[0] | [.status, .note] | join(": ")')" "declined: One item left"
expect "viewers cannot change a release" "$(TOKEN=$VIEWER_TOKEN status POST /v1/releases/$RP1/links '{"url":"https://example.com","category":"Designs"}')" 403
expect "related work takes only web addresses" "$(status POST /v1/releases/$RP1/links '{"url":"javascript:alert(1)","category":"Designs"}') $(call POST /v1/releases/$RP1/links '{"url":"example.com/design","category":"Designs"}' | jq -r '.[0] | [.title, .url] | join(" ")')" "400 example.com https://example.com/design"
expect "the summary says what is left" "$(call POST /v1/releases/$RP1/summary '{}' | jq -r .text | head -1)" "**Page 1** is 50% done: 1 of 2 work items finished, 0 in progress and 1 to do. It has no release date yet."
expect "releasing moves unfinished work and stamps the date" "$(call PATCH /v1/projects/$KEY/releases/$RP1 "{\"released\":true,\"moveUnfinishedTo\":\"$RP2\"}" | jq -r '[.status, .progress.total, .release_date != null] | join(" ")') $(call GET /v1/releases/$RP2/items | jq -r '.[0].ref')" "released 1 true $RI2"
expect "the release's history tells it" "$(call GET /v1/releases/$RP1/history | jq -r "[(map(select(.ref == \"$RI2\") | .text) | sort | join(\"+\")), (map(select(.text == \"released it and moved 1 unfinished item to Page 2\")) | length), (map(select(.text == \"asked Dev to approve\")) | length)] | join(\" \")")" "added+removed 1 1"
TOLD=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  TOLD=$(call GET "/v1/notifications?limit=50" | jq "[.notifications[] | select(.kind == \"declined\" and .releaseId == \"$RP1\")] | length")
  [ "$TOLD" -gt 0 ] && break; sleep 1
done
expect "whoever asked hears the answer" "$TOLD" 1

# A ticket's own page, as in Jira: comments, mentions, reactions, files, work log, watchers, parent and people fields.
TK=$(call POST /v1/projects/$KEY/items '{"type":"story","title":"Ticket page"}' | jq -r .ref)
QA_ID=$(call GET /v1/members | jq -r ".[] | select(.email == \"qa$n@example.com\") | .id")
CM=$(TOKEN=$DEV_TOKEN call POST /v1/items/$TK/comments "{\"body\":\"@[QA](user:$QA_ID) see $SREF\"}" | jq -r .id)
RP=$(call POST /v1/items/$TK/comments "{\"body\":\"Looking now\",\"parentId\":\"$CM\"}" | jq -r .id)
ACT=$(call GET /v1/items/$TK/activity)
expect "a comment and its reply, with the ticket it names live" "$(echo "$ACT" | jq -r "[(.comments | length), .comments[1].parent_id == \"$CM\", .refs[0].ref] | join(\" \")")" "2 true $SREF"
expect "people who comment watch the ticket" "$(echo "$ACT" | jq '.watchers | length')" 2
expect "only its author edits a comment" "$(status PATCH /v1/items/$TK/comments/$CM '{"body":"x"}')" 403
expect "an edited comment says so" "$(TOKEN=$DEV_TOKEN call PATCH /v1/items/$TK/comments/$CM "{\"body\":\"see $SREF first\"}" >/dev/null; call GET /v1/items/$TK/activity | jq '.comments[0].edited_at != null')" true
# Changes made offline are sent with a key, so one whose answer got lost can be sent again.
AGAIN_TK=$(call POST /v1/projects/$KEY/items '{"type":"task","title":"Sent twice"}' | jq -r .ref)
AGAIN_KEY=$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen)
again() { curl -fsS -X POST "$API/v1/items/$AGAIN_TK/comments" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H "idempotency-key: $1" -d '{"body":"Once"}' | jq -r .id; }
expect "a change sent twice with one key gives the first answer" "$([ "$(again "$AGAIN_KEY")" = "$(again "$AGAIN_KEY")" ] && echo same)" same
expect "and is saved once" "$(call GET /v1/items/$AGAIN_TK/activity | jq '.comments | length')" 1
call PUT /v1/items/$TK/comments/$CM/reactions '{"emoji":"👍","on":true}' >/dev/null
expect "a reaction counts once per person" "$(call PUT /v1/items/$TK/comments/$CM/reactions '{"emoji":"👍","on":true}' >/dev/null; call GET /v1/items/$TK/activity | jq -c '.comments[0].reactions[0] | [(.people | length), .mine]')" "[1,true]"
expect "a removed comment with replies leaves a gap" "$(TOKEN=$DEV_TOKEN call DELETE /v1/items/$TK/comments/$CM >/dev/null; call GET /v1/items/$TK/activity | jq -c '.comments[0] | [.deleted, .body]')" '[true,""]'
expect "the gap goes with its last reply" "$(call DELETE /v1/items/$TK/comments/$RP >/dev/null; call GET /v1/items/$TK/activity | jq '.comments | length')" 0
expect "viewers cannot comment" "$(TOKEN=$VIEWER_TOKEN status POST /v1/items/$TK/comments '{"body":"hi"}')" 403
FILE=$(curl -fsS -X POST "$API/v1/items/$TK/attachments?name=../evil.html&type=text/html" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: application/octet-stream' --data-binary '<script>alert(1)</script>')
expect "a file keeps only its own name" "$(echo "$FILE" | jq -r '[.file_name, .size] | join(" ")')" "evil.html 25"
expect "an uploaded page downloads instead of running" "$(curl -fsS -D - -o /dev/null "$API/v1/items/$TK/attachments/$(echo "$FILE" | jq -r .id)" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" | tr -d '\r' | grep -ic -e '^content-type: application/octet-stream' -e '^content-disposition: attachment')" 2
expect "members cannot remove someone else's file" "$(TOKEN=$DEV_TOKEN status DELETE /v1/items/$TK/attachments/$(echo "$FILE" | jq -r .id))" 403
call PATCH /v1/items/$TK '{"estimate":"1d"}' >/dev/null
call POST /v1/items/$TK/worklogs '{"time":"2h 30m","note":"Set up"}' >/dev/null
expect "logged work counts against the estimate" "$(call GET /v1/items/$TK/activity | jq -c '.time')" '{"estimate":480,"spent":150,"remaining":330}'
expect "a time that isn't one is refused" "$(status POST /v1/items/$TK/worklogs '{"time":"a while"}')" 400
EPIC2=$(call POST /v1/projects/$KEY/items '{"type":"epic","title":"Parent"}' | jq -r .ref)
expect "a ticket moves under an epic and out again" "$(call PATCH /v1/items/$TK "{\"parentRef\":\"$EPIC2\"}" >/dev/null; a=$(call GET /v1/items/$TK | jq -r .parent_ref); call PATCH /v1/items/$TK '{"parentRef":null}' >/dev/null; echo "$a $(call GET /v1/items/$TK | jq -r .parent_ref)")" "$EPIC2 null"
OLD_FIELDS=$(call GET /v1/projects/$KEY/fields | jq -c '[.[] | {id, name, kind, options, itemTypes: .item_types}]')
call PUT /v1/projects/$KEY/fields "$(echo "$OLD_FIELDS" | jq -c '{fields: (. + [{name:"PM Owner",kind:"user"},{name:"QA Handover Date",kind:"date"}])}')" >/dev/null
expect "person and date fields" "$(call PATCH /v1/items/$TK "{\"fields\":{\"PM Owner\":\"dev$n@example.com\",\"QA Handover Date\":\"2027-01-08\"}}" | jq -c "[.fields[]] | sort == ([\"$DEV\", \"2027-01-08\"] | sort)")" true
expect "a date field takes only dates" "$(status PATCH /v1/items/$TK '{"fields":{"QA Handover Date":"soon"}}')" 400
expect "history names people and values" "$(call GET /v1/items/$TK/activity | jq '[.history[].changes[] | select(.field == "PM Owner" and .kind == "person" and .to == "Dev")] | length')" 1
call PUT /v1/projects/$KEY/pinned-fields '{"fields":["due"]}' >/dev/null
expect "pinned fields are each person's own" "$(echo "$(call GET /v1/items/$TK/activity | jq -c .pinned) $(TOKEN=$DEV_TOKEN call GET /v1/items/$TK/activity | jq -c .pinned)")" '["due"] ["sprint","release"]'
expect "a watcher can stop" "$(TOKEN=$DEV_TOKEN call DELETE /v1/items/$TK/watch >/dev/null; TOKEN=$DEV_TOKEN call GET /v1/items/$TK/activity | jq .watching)" false
MENTIONED=0
for _ in 1 2 3 4 5 6 7 8 9 10; do
  MENTIONED=$(call GET "/v1/notifications?limit=50" | jq "[.notifications[] | select(.kind == \"mentioned\" and .ref == \"$TK\")] | length")
  [ "$MENTIONED" -gt 0 ] && break; sleep 1
done
expect "a mention reaches the person" "$MENTIONED" 1

# AI test drafts with the workspace's own key. Runs when the API has
# TRACE_SECRET_KEY; CI points ANTHROPIC_BASE_URL at scripts/fake-anthropic.mjs.
if [ "$(call GET /v1/ai/settings | jq -r .serverReady)" = true ]; then
  AI_KEY=${AI_KEY:-sk-ant-smoke-test-key-000001}
  expect "members cannot set the AI key" "$(TOKEN=$DEV_TOKEN status PUT /v1/ai/settings "{\"apiKey\":\"$AI_KEY\"}")" 403
  AIS=$(call PUT /v1/ai/settings "{\"apiKey\":\"$AI_KEY\"}")
  expect "the key is never returned, only a hint" "$(echo "$AIS" | jq -r '[.configured, .keyHint] | join(" ")')" "true …${AI_KEY: -4}"
  STORY2=$(call POST /v1/projects/$KEY/items '{"type":"story","title":"Checkout","criteria":["A valid card is charged","A declined card shows an error"]}' | jq -r .ref)
  expect "viewers cannot ask for drafts" "$(TOKEN=$VIEWER_TOKEN status POST /v1/items/$STORY2/test-drafts)" 403
  DRAFTS=$(TOKEN=$DEV_TOKEN call POST /v1/items/$STORY2/test-drafts)
  expect "AI drafts two cases and a question" "$(echo "$DRAFTS" | jq -r '[(.drafts|length), (.questions|length)] | join(" ")')" "2 1"
  expect "a criterion number the story lacks is dropped" "$(echo "$DRAFTS" | jq -c '.drafts[1].criteria')" "[2]"
  D1=$(echo "$DRAFTS" | jq -r '.drafts[0].id'); D2=$(echo "$DRAFTS" | jq -r '.drafts[1].id')
  expect "drafts are not test cases until accepted" "$(call GET /v1/items/$STORY2 | jq '[.criteria[].covered_by[]] | length')" 0
  ACCEPTED=$(TOKEN=$DEV_TOKEN call POST /v1/ai/drafts/$D1/accept '{"title":"Pay with a valid Visa card"}')
  echo "accepted: $(echo "$ACCEPTED" | jq -c '{case: .testCase.ref, title: .testCase.title, tags: .testCase.tags}')"
  expect "accepting creates a case that covers its criterion" "$(call GET /v1/items/$STORY2 | jq -r '.criteria[0].covered_by[0].title')" "Pay with a valid Visa card"
  expect "a decided draft cannot be accepted twice" "$(status POST /v1/ai/drafts/$D1/accept '{}')" 409
  expect "a made-up reason is refused" "$(status POST /v1/ai/drafts/$D2/reject '{"reason":"boring"}')" 400
  expect "a draft can be rejected, with a reason" "$(call POST /v1/ai/drafts/$D2/reject '{"reason":"vague","note":"Which error?"}' | jq -r '[.status, .rejectReason, .rejectNote] | join(" ")')" "rejected vague Which error?"
  expect "no drafts left to review" "$(call GET /v1/items/$STORY2/test-drafts | jq length)" 0
  call POST /v1/items/$TK/comments '{"body":"Is the scope agreed?"}' >/dev/null
  expect "AI suggests a reply and saves nothing" "$(echo "$(TOKEN=$DEV_TOKEN call POST /v1/items/$TK/assist '{"kind":"reply"}' | jq -r .text) $(call GET /v1/items/$TK/activity | jq '.comments | length')")" "Thanks QA, I'll check and come back to you today. 1"
  expect "viewers cannot ask AI to write" "$(TOKEN=$VIEWER_TOKEN status POST /v1/items/$TK/assist '{"kind":"status"}')" 403
  ASKED=$(TOKEN=$DEV_TOKEN call POST /v1/items/$TK/assist '{"kind":"status"}' | jq -r .callId)
  expect "the person who asked says whether they kept it, nobody else" "$(TOKEN=$DEV_TOKEN call POST /v1/ai/calls/$ASKED/feedback '{"outcome":"edited"}' | jq -r .outcome) $(status POST /v1/ai/calls/$ASKED/feedback '{"outcome":"used"}')" "edited 404"
  expect "AI usage counts what people kept, changed and turned down" "$(TOKEN=$VIEWER_TOKEN call GET /v1/projects/$KEY/ai-usage | jq -c '[.features[] | select(.feature == "draft_tests" or .feature == "assist_status") | [.feature, .decisions.unchanged, .decisions.edited, .decisions.rejected]] | sort')" '[["assist_status",0,1,0],["draft_tests",0,1,1]]'
  expect "and why, without the words anyone sent" "$(call GET /v1/projects/$KEY/ai-usage | jq -r '.rejections[0] | [.item, .reason, .note] | join(" ")')" "$STORY2 vague Which error?"
  expect "an outsider sees no AI usage" "$(TOKEN=$RT WS=$RW status GET /v1/projects/$KEY/ai-usage)" 404
  expect "members don't see the token limit" "$(TOKEN=$DEV_TOKEN call GET /v1/ai/settings | jq 'has("monthlyTokenLimit") or has("tokensThisMonth")')" false
  expect "no two-digit limits" "$(status PUT /v1/ai/settings '{"monthlyTokenLimit":10}')" 400
  call PUT /v1/ai/settings '{"monthlyTokenLimit":1000}' >/dev/null
  if [ -n "${DATABASE_URL:-}" ] && command -v psql >/dev/null; then
    psql -q "$DATABASE_URL" -c "INSERT INTO ai_calls (workspace_id, feature, prompt_version, model, input_tokens, duration_ms, actor) VALUES ('$WS', 'smoke', '0', 'fake', 1000, 1, 'smoke')"
    expect "at the monthly limit AI stops and says what to do" "$(TOKEN=$DEV_TOKEN status POST /v1/items/$TK/assist '{"kind":"status"}')" 429
  fi
  expect "an admin takes the limit away" "$(call PUT /v1/ai/settings '{"monthlyTokenLimit":null}' | jq -r .monthlyTokenLimit) $(TOKEN=$DEV_TOKEN status POST /v1/items/$TK/assist '{"kind":"status"}')" "null 201"
  # What a person can't open must not reach them through a design's sources either.
  HID=HID$((n % 1000)); call POST /v1/projects "{\"key\":\"$HID\",\"name\":\"Hidden\",\"access\":\"private\"}" >/dev/null
  SECRET_ITEM=$(call POST /v1/projects/$HID/items '{"type":"story","title":"Unannounced","description":"Not public yet"}' | jq -r .ref)
  call POST /v1/items/$STORY2/links "{\"label\":\"relates to\",\"ref\":\"$SECRET_ITEM\"}" >/dev/null
  expect "a linked item in a project you can't open is not read for you" "$(call POST /v1/items/$STORY2/requirements '{}' | jq '[.sources[] | select(.ref == "'"$SECRET_ITEM"'")] | length') $(TOKEN=$DEV_TOKEN call POST /v1/items/$STORY2/requirements '{}' | jq '[.sources[] | select(.ref == "'"$SECRET_ITEM"'")] | length')" "1 0"
  # Test cases from a ticket's requirements (Test Management > Generate from requirements).
  STORY3=$(call POST /v1/projects/$KEY/items '{"type":"story","title":"Pay by card","description":"Shoppers pay at checkout. Old spec: https://example.com/wiki/spaces/PAY/pages/77/Spec","criteria":["A valid card is charged","A declined card keeps the cart","The receipt shows the last four digits"]}' | jq -r .ref)
  expect "a story from another project can't be read along" "$(TOKEN=$DEV_TOKEN status POST /v1/items/$STORY3/requirements "{\"with\":[\"$SECRET_ITEM\"]}")" 400
  expect "viewers cannot generate from requirements" "$(TOKEN=$VIEWER_TOKEN status POST /v1/items/$STORY3/test-design '{}')" 403
  PREV=$(TOKEN=$DEV_TOKEN call POST /v1/items/$STORY3/requirements '{"notes":"Product, 12 Dec: a failed payment never creates an order."}')
  expect "the preview lists the ticket and notes, and an off-site page as not read" "$(echo "$PREV" | jq -r '[([.sources[].kind | select(IN("wiki", "code", "flow", "tests") | not)] | join(",")), (.criteria | length), (.skipped | length)] | join(" ")')" "ticket,notes 3 1"
  expect "and says what it looked through in the project" "$(echo "$PREV" | jq -r '[.checked[].kind] | join(",")')" "wiki,code,flow,tests"
  DESIGN=$(TOKEN=$DEV_TOKEN call POST /v1/items/$STORY3/test-design '{"surfaces":["Web","API"]}')
  expect "the gate fails a criterion with no case" "$(echo "$DESIGN" | jq -r '[.design.gate.verdict, (.design.gate.findings[] | select(.rule == "coverage") | .message)] | join(" | ")')" "FAIL | AC-3 has no test case: The receipt shows the last four digits"
  expect "cases come acceptance criteria first, must-never last" "$(echo "$DESIGN" | jq -r '[(.drafts | length), .drafts[0].tracesTo[0], .drafts[-1].tracesTo[0], .drafts[-1].title] | join(" | ")')" "4 | AC-1 | NV-1 | [API] Verify a double submit charges once"
  expect "a check that passes whatever the app does is flagged on its case" "$(echo "$DESIGN" | jq -r '[.drafts[] | .findings[] | select(.rule == "weak-check")] | length')" 1
  DC=$(TOKEN=$DEV_TOKEN call POST /v1/ai/drafts/$(echo "$DESIGN" | jq -r '.drafts[0].id')/accept '{}')
  expect "an accepted case keeps its priority and covers its criterion" "$(echo "$DC" | jq -r .testCase.priority) $(call GET /v1/items/$STORY3 | jq -r '.criteria[0].covered_by | length')" "high 1"
  expect "the latest design shows what was accepted" "$(call GET /v1/items/$STORY3/test-design | jq -r '[.design.id == "'"$(echo "$DESIGN" | jq -r .design.id)"'", (.drafts[0].caseRef != null), ([.drafts[] | select(.status == "pending")] | length)] | join(" ")')" "true true 3"
  expect "the page lists the ticket as recently generated" "$(call GET /v1/projects/$KEY/test-designs | jq -r '.[0] | [.item, .verdict, .accepted, .pending] | join(" ")')" "$STORY3 FAIL 1 3"
  # A design keeps its versions: one for each time it is generated, and one for each time a person changes it.
  CHANGE=$(echo "$DESIGN" | jq -c '{version: 1, criteria: [], never: [.design.analysis.must_never_happen[] | {id, text}], rules: [{text: "Gift cards are charged first"}], questions: []}')
  expect "viewers cannot change a design" "$(TOKEN=$VIEWER_TOKEN status PUT /v1/items/$STORY3/test-design "$CHANGE")" 403
  expect "a person's change makes a new version and keeps the cases" "$(TOKEN=$DEV_TOKEN call PUT /v1/items/$STORY3/test-design "$CHANGE" | jq -r '[.design.version, .design.sources.editedFrom, .difference.added[0], (.drafts | length)] | join(" ")')" "2 1 BR-1 4"
  expect "a change to a version that is no longer the newest is refused" "$(TOKEN=$DEV_TOKEN status PUT /v1/items/$STORY3/test-design "$CHANGE")" 409
  call POST /v1/items/$STORY3/criteria '{"text":"An expired card says so"}' >/dev/null
  expect "a criterion added later is named as a change" "$(call GET /v1/items/$STORY3/test-design | jq -r '[.changes[].what] | join(",")')" "criteria"
  AGAIN=$(TOKEN=$DEV_TOKEN call POST /v1/items/$STORY3/test-design "{\"with\":[\"$STORY2\"]}")
  expect "generating again keeps what the person wrote and reads the story chosen with it" "$(echo "$AGAIN" | jq -r '[.design.version, ([.design.analysis.business_rules[] | select(.edited_by != null) | .text] | join(",")), ([.design.sources.read[] | select(.kind == "selected")] | length), (.changes | length)] | join(" | ")')" "3 | Gift cards are charged first | 1 | 0"
  expect "drafts of the older versions no longer wait for a review" "$(call GET /v1/items/$STORY3/test-drafts | jq -c 'map(.id) | sort')" "$(echo "$AGAIN" | jq -c '[.drafts[].id] | sort')"
  expect "the first version can still be read" "$(call GET "/v1/items/$STORY3/test-design?version=1" | jq -r '[.design.version, (.drafts | length), (.versions | length)] | join(" ")')" "1 4 3"
  if [ -n "${JS:-}" ]; then
    FJD=$(call POST /v1/items/FJ-1013/requirements '{}')
    expect "a ticket from Jira reads its parent and its linked Confluence page, and says why Figma is not read" "$(echo "$FJD" | jq -r '[([.sources[].kind | select(IN("wiki", "code", "flow", "tests") | not)] | join(",")), (.sources[] | select(.kind == "page") | .label), (.skipped[0] | "\(.label): \(.reason)")] | join(" | ")')" "ticket,parent,page | Checkout payment spec | Checkout designs: Trace reads only Confluence pages"
    FJG=$(call POST /v1/items/FJ-1013/test-design '{}')
    expect "the wiki page's rule becomes a business rule with a boundary case" "$(echo "$FJG" | jq -r '[.design.analysis.business_rules[0].text, ([.drafts[] | select(.kind == "boundary")] | length)] | join(" | ")')" "Orders above 5000 need an extra confirmation step | 1"
  fi
  AITRIAGE=$(call POST /v1/runs/$TRUN/triage '{"useAi":true}')
  expect "the model reviews each group" "$(echo "$AITRIAGE" | jq -r '[.groups[0].aiReviewed, .groups[0].draft.title, (.summary != null)] | join(" | ")')" "true | Checkout fails with a server error for saved cards | true"
  AIBRIEF=$(call POST /v1/releases/$REL/brief '{"useAi":true}')
  expect "AI writes the brief but not the verdict or unknown ids" "$(echo "$AIBRIEF" | jq -r '[.aiWritten, .verdict, (.mustFix | index("NOPE-999") == null)] | join(" ")')" "true no-go true"
  expect "AI summarises a release from its own numbers" "$(call POST /v1/releases/$REL/summary '{"useAi":true}' | jq -r .text)" "The release has $(call GET /v1/releases/$REL | jq .progress.total) work items."
  AICODE=$(call POST /v1/items/$SREF/code-summary '{"useAi":true}')
  expect "AI summarises the linked code but the level stays the rules'" "$(echo "$AICODE" | jq -r '[.aiWritten, .level, (.testIdeas | length), (.criteriaCheck | map(select(.note == "Made up.")) | length)] | join(" ")')" "true high 2 0"
  UPUSH2="{\"ref\":\"refs/heads/main\",\"repository\":{\"full_name\":\"acme/shop\"},\"commits\":[{\"id\":\"cab5555$n\",\"message\":\"bump deps\",\"url\":\"https://github.com/acme/shop/commit/cab5555\",\"author\":{\"username\":\"bo\"},\"added\":[],\"modified\":[\"package.json\"],\"removed\":[]},{\"id\":\"cab6666$n\",\"message\":\"rewrite everything\",\"url\":\"https://github.com/acme/shop/commit/cab6666\",\"author\":{\"username\":\"bo\"},\"added\":[],\"modified\":[\"x.ts\"],\"removed\":[]}]}"
  curl -fsS -X POST "$HOOK" -H 'content-type: application/json' -H 'x-github-event: push' -H "x-hub-signature-256: sha256=$(printf '%s' "$UPUSH2" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $NF}')" -d "$UPUSH2" >/dev/null
  AIM=$(call POST /v1/projects/$KEY/unlinked-commits/suggest '{}')
  expect "AI matching never names an item that does not exist, and links nothing" "$(echo "$AIM" | jq -r "[.commits[] | select(.sha == \"cab6666$n\" or .sha == \"cab5555$n\") | .ai.ref] | map(. // \"none\") | join(\" \")") $(echo "$AIM" | jq -r '[.commits[] | select(.resolution != null)] | length')" "none none 0"
  expect "a commit can be ignored" "$(call POST /v1/unlinked-commits/$(echo "$AIM" | jq -r ".commits[] | select(.sha == \"cab5555$n\") | .id")/ignore | jq -r .ignored)" true
  call PUT /v1/ai/settings '{"apiKey":"sk-ant-wrong-key-for-smoke-test"}' >/dev/null
  expect "a rejected key is reported to the caller" "$(status POST /v1/items/$STORY2/test-drafts)" 400
fi

# Plain-English cases followed in a browser, against scripts/demo-shop.mjs, by apps/runner.
SHOP=${SHOP_SITE:-http://localhost:4050}
RUNNER=$(dirname "$0")/../apps/runner/dist/main.js
if curl -fs -o /dev/null "$SHOP/login" && [ -f "$RUNNER" ]; then
  BC() { call POST /v1/projects/$KEY/cases "{\"title\":\"$1\",\"tags\":[\"browser-$n\"],\"steps\":$2}" | jq -r .ref; }
  B1=$(BC "Sign in" '[{"action":"Go to \"/login\""},{"action":"Type \"ann@example.com\" into \"Email\", then type \"pizza123\" into \"Password\""},{"action":"Click \"Sign in\"","expected":"See \"Welcome back, Ann\"; URL contains \"/menu\""}]')
  B2=$(BC "Order" '[{"action":"Open \"/login\""},{"action":"Sign in as Ann","expected":"The menu opens"},{"action":"Click \"Add Margherita\"","expected":"See \"Cart (1)\""},{"action":"Click \"Cart (1)\"","expected":"See \"Total: $12.50\""},{"action":"Click \"Place order\"","expected":"See \"Order placed\""}]')
  B3=$(BC "Coupon" '[{"action":"Go to \"/cart\""},{"action":"Type \"SAVE10\" into \"Coupon\" and then click \"Apply\"","expected":"See \"Coupon applied\""}]')
  B4=$(BC "Apple Pay" '[{"action":"Go to \"/cart\""},{"action":"Pay with Apple Pay","expected":"See \"Order placed\""}]')
  BRUN() { call POST "/v1/projects/$KEY/browser-runs$1" "{\"baseUrl\":\"$SHOP\",\"tag\":\"browser-$n\"}"; }
  expect "viewers cannot start a browser run" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/browser-runs "{\"baseUrl\":\"$SHOP\",\"tag\":\"browser-$n\"}")" 403
  expect "a browser run needs a web address" "$(status POST /v1/projects/$KEY/browser-runs '{"baseUrl":"file:///etc/passwd","tag":"x"}')" 400
  expect "without AI, steps the runner can't read block their case" "$(BRUN '?dryRun=true&ai=false' | jq -r '[.runnable, .blocked, (.cases[] | select(.caseRef == "'$B2'") | .blocked)] | join(" ")')" "2 2 step 2: can't read \"Sign in as Ann\""
  if [ "$(call GET /v1/ai/settings | jq -r .serverReady)" = true ]; then
    # The AI checks above leave a wrong key behind; put the working one back.
    call PUT /v1/ai/settings "{\"apiKey\":\"${AI_KEY:-sk-ant-smoke-test-key-000001}\"}" >/dev/null
    PLAN=$(BRUN '?dryRun=true')
    expect "the team's model rewrites unclear steps, and says when it can't" "$(echo "$PLAN" | jq -r '[.runnable, (.cases[] | select(.caseRef == "'$B2'") | .steps[1].rewritten.action), (.cases[] | select(.caseRef == "'$B4'") | .blocked)] | join(" | ")')" "3 | Type \"ann@example.com\" into \"Email\"; type \"pizza123\" into \"Password\"; click \"Sign in\" | step 2: The step does not say which button or field to use."
    expect "a dry run starts nothing" "$(echo "$PLAN" | jq -r .run)" null
    BR=$(BRUN '' | jq -r .run)
    expect "the run queues the readable cases" "$(call GET /v1/runs/$BR/browser-queue | jq -r '[.queued, .running, .done] | join(" ")')" "3 0 0"
    TRACE_URL=$API TRACE_TOKEN=$TOKEN TRACE_WORKSPACE=$WS RUNNER_NAME=smoke node "$RUNNER" --once > /tmp/smoke-runner.txt 2>&1
    BRD=$(call GET /v1/runs/$BR)
    expect "the runner passes, fails and blocks cases as written" "$(echo "$BRD" | jq -r '[.source, .summary.passed, .summary.failed, .summary.blocked, (.completed_at != null)] | join(" ")')" "browser 2 1 1 true"
    expect "a failure names the step and what was missing" "$(echo "$BRD" | jq -r ".results[] | select(.caseRef == \"$B3\") | .message")" "Step 2 (Type \"SAVE10\" into \"Coupon\" and then click \"Apply\"): expected to see \"Coupon applied\", but it isn't on the page"
    expect "each step keeps its outcome, how the model read it and a screenshot" "$(echo "$BRD" | jq -r ".results[] | select(.caseRef == \"$B2\") | [(.evidence | length), ([.evidence[] | select(.shot != null)] | length), .evidence[1].readAs != null, .recorded_by] | join(\" \")")" "5 5 true runner:smoke"
    SHOT=$(echo "$BRD" | jq -r ".results[] | select(.caseRef == \"$B1\") | .evidence[2].shot")
    expect "screenshots are JPEGs for members of the workspace only" "$(curl -s -o /dev/null -w '%{content_type}' "$API/v1/shots/$SHOT" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS") $(TOKEN= status GET /v1/shots/$SHOT)" "image/jpeg 401"
    expect "an empty queue gives no job" "$(call POST /v1/runner/claim '{}' | jq -r .job)" null
  fi

  # Test automation: an environment with a secret, a suite of browser and API tests, a renamed button
  # found again, an exploration that drafts tests, and a schedule.
  T=/v1/projects/$KEY
  run_queue() { TRACE_URL=$API TRACE_TOKEN=$TOKEN TRACE_WORKSPACE=$WS RUNNER_NAME=smoke node "$RUNNER" --once > /tmp/smoke-runner.txt 2>&1; }
  expect "viewers cannot add an environment" "$(TOKEN=$VIEWER_TOKEN status POST $T/environments "{\"name\":\"Staging\",\"baseUrl\":\"$SHOP\",\"variables\":[]}")" 403
  TE=$(call POST $T/environments "{\"name\":\"Staging\",\"baseUrl\":\"$SHOP\",\"variables\":[{\"name\":\"user\",\"value\":\"ann@example.com\"},{\"name\":\"password\",\"value\":\"pizza123\",\"secret\":true},{\"name\":\"apiKey\",\"value\":\"slice-key\",\"secret\":true}]}" | jq -r .id)
  expect "an environment's secrets are never sent back" "$(call GET $T/environments | jq -c '[.[0].variables[].value]')" '["ann@example.com",null,null]'
  AC() { call POST $T/cases "{\"title\":\"$1\",\"tags\":[\"auto-$n\"],\"steps\":$2}" | jq -r .ref; }
  T1=$(AC "Sign in" '[{"action":"Go to \"/login\""},{"action":"Type \"{{user}}\" into \"Email\", then type \"{{password}}\" into \"Password\""},{"action":"Click \"Log in\"","expected":"See \"Welcome back, Ann\""}]')
  T2=$(AC "Orders API" '[{"action":"Set header \"Authorization\" to \"Bearer {{apiKey}}\""},{"action":"Send POST /api/orders","data":"{\"pizza\": \"Margherita\", \"quantity\": 2}","expected":"Status is 201; response \"total\" is 25"},{"action":"Save response \"id\" as \"order\""},{"action":"Send GET /api/orders/{{order}}","expected":"Status is 200; response \"status\" is \"placed\""},{"action":"Cleanup: send DELETE /api/orders/{{order}}","expected":"Status is 204"}]')
  TS=$(call POST $T/suites "{\"name\":\"Smoke\",\"tag\":\"auto-$n\",\"environmentId\":\"$TE\"}" | jq -r .id)
  expect "viewers cannot run a suite" "$(TOKEN=$VIEWER_TOKEN status POST $T/suites/$TS/run '{}')" 403
  TR=$(call POST $T/suites/$TS/run '{}' | jq -r .run)
  run_queue
  TRD=$(call GET /v1/runs/$TR)
  expect "a suite runs browser and API tests with its environment's values" "$(echo "$TRD" | jq -r '[.summary.passed, .summary.failed // 0, .summary.blocked // 0] | join(" ")')" "2 0 0"
  expect "a run never shows a secret" "$(echo "$TRD" | grep -c 'pizza123\|slice-key' || true)" 0
  HEAL=$(call GET $T/heals)
  expect "a renamed button is found again, and waits for a person" "$(echo "$HEAL" | jq -r '.[0] | [.caseRef, .was, .found, .status] | join(" | ")')" "$T1 | Log in | Sign in | waiting"
  expect "nobody changed the test yet" "$(call GET /v1/cases/$T1 | jq -r '.steps[2].action')" 'Click "Log in"'
  call POST $T/heals/$(echo "$HEAL" | jq -r '.[0].id')/accept >/dev/null
  expect "accepting it updates the test" "$(call GET /v1/cases/$T1 | jq -r '.steps[2].action')" 'Click "Sign in"'
  expect "a suite can be taken away as Playwright code" "$(call GET $T/suites/$TS/playwright | jq -r .code | grep -c "^test(\"$KEY-TC-")" 2
  X=$(call POST $T/explorations "{\"environmentId\":\"$TE\",\"startPath\":\"/menu\",\"firstCaseRef\":\"$T1\",\"maxPages\":10}" | jq -r .id)
  run_queue
  XD=$(call GET $T/explorations/$X)
  expect "exploring finds the broken link and drafts tests" "$(echo "$XD" | jq -r '[.status, (.problems[] | select(.kind == "broken") | .path), .stepsBefore, (.waiting > 0)] | join(" ")')" "done /offers 3 true"
  expect "each page is split into its parts, with the tests that are possible there" "$(echo "$XD" | jq -r '[(.pages[] | select(.path == "/menu") | (.sections | map(.kind) | join(","))), ([.drafts[] | select(.page == "/menu" and .section == 2)][0] | .title, .ready)] | join(" ")')" "top,content,list Add Margherita on Menu false"
  XP=$(echo "$XD" | jq -r '.pages[0].picture')
  expect "the picture of a page is for members only" "$(status GET /v1/exploration-pictures/$XP) $(TOKEN='' status GET /v1/exploration-pictures/$XP)" "200 401"
  XF=$(echo "$XD" | jq -r '[.drafts[] | select(.kind == "flow")][0].id')
  expect "viewers cannot say what a page should show" "$(TOKEN=$VIEWER_TOKEN status PUT $T/explorations/$X/drafts/$XF '{"sees":"Order placed"}')" 403
  call PUT $T/explorations/$X/drafts/$XF '{"sees":"Order placed"}' >/dev/null
  XR=$(call POST $T/explorations/$X/accept "{\"ids\":[\"$XF\"]}" | jq -r '.runnable[0]')
  XRUN=$(call POST $T/browser-runs "{\"environmentId\":\"$TE\",\"caseRefs\":[\"$XR\"]}" | jq -r .run)
  run_queue
  expect "a drafted flow orders a pizza once a person said what to expect" "$(call GET /v1/runs/$XRUN | jq -r '[.results[].status] | join(" ")')" passed
  expect "the draft names the test it became" "$(call GET $T/explorations/$X | jq -r --arg id "$XF" '.drafts[] | select(.id == $id) | [.status, .caseRef] | join(" ")')" "accepted $XR"
  XA=$(call POST $T/explorations/$X/accept "{\"ids\":[\"$(echo "$XD" | jq -r '[.drafts[] | select(.ready)][0].id')\"],\"suiteId\":\"$TS\"}" | jq -r '.accepted[0]')
  expect "an accepted draft becomes a test in the suite, after the steps that sign in" "$(call GET $T/suites/$TS | jq -r --arg r "$XA" '[.cases[] | select(.ref == $r) | .picked] | join(" ")') $(call GET /v1/cases/$XA | jq -r '.steps[0].action')" 'true Go to "/login"'
  expect "a draft is decided once" "$(call POST $T/explorations/$X/accept "{\"ids\":[\"$(echo "$XD" | jq -r '[.drafts[] | select(.ready)][0].id')\"]}" | jq -r '.accepted | length')" 0
  if [ "$(call GET /v1/ai/settings | jq -r .configured)" = true ]; then
    expect "a journey with a button the app doesn't have is left out" "$(call POST $T/explorations/$X/ai-drafts | jq -r '[.added, .dropped] | join(" ")')" "1 1"
  fi
  # The screen of a running test: only the newest, for members, and gone when the test ends.
  LR=$(call POST $T/suites/$TS/run '{}' | jq -r .run)
  LJ=$(curl -fsS -X POST "$API/v1/runner/claim" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'x-trace-runner: 4' -H 'content-type: application/json' -d '{"runner":"by-hand"}' | jq -r .job.id)
  screen() { curl -s -o /dev/null -w '%{http_code}' -X POST "$API/v1/runner/jobs/$LJ/screen" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'content-type: image/jpeg' --data-binary "$1"; }
  expect "a live screen has to be a picture" "$(screen 'not a picture')" 400
  printf '\xff\xd8\xff\xe0' > /tmp/smoke-screen.jpg
  expect "the newest screen of a running test takes the place of the one before" "$(screen @/tmp/smoke-screen.jpg) $(screen @/tmp/smoke-screen.jpg) $(call GET /v1/runs/$LR/map | jq -c '[.tests[] | select(.status == "running") | .live, (.doing | length > 0)]')" "201 201 [2,true]"
  LT=$(call GET /v1/runs/$LR/map | jq -r '.tests[] | select(.status == "running") | .id')
  expect "members can watch it, and nobody else" "$(status GET /v1/live-screens/$LT) $(TOKEN='' status GET /v1/live-screens/$LT)" "200 401"
  call POST /v1/runner/jobs/$LJ/result '{"status":"passed","steps":[]}' >/dev/null
  expect "it is gone when the test is over" "$(status GET /v1/live-screens/$LT) $(screen @/tmp/smoke-screen.jpg)" "404 409"
  run_queue
  # A site that makes the browser ask: the login is kept sealed, and only a runner that can answer gets it.
  GE=$(call POST $T/environments "{\"name\":\"Behind a login\",\"baseUrl\":\"$SHOP\",\"variables\":[],\"login\":{\"user\":\"gate\",\"password\":\"keep-out\"}}")
  GID=$(echo "$GE" | jq -r .id)
  expect "the browser's login is never sent back, and stays when the environment is saved without it" "$(echo "$GE" | jq -c .login) $(call PUT $T/environments/$GID "{\"name\":\"Behind a login\",\"baseUrl\":\"$SHOP\"}" | jq -c .login)" '{"user":"gate"} {"user":"gate"}'
  GC=$(call POST $T/cases '{"title":"The front page opens","steps":[{"action":"Go to \"/\"","expected":"See \"Slice\""}]}' | jq -r .ref)
  expect "a test for a site behind a login is queued" "$(call POST $T/browser-runs "{\"environmentId\":\"$GID\",\"caseRefs\":[\"$GC\"]}" | jq -r .runnable)" 1
  asks() { curl -fsS -X POST "$API/v1/runner/claim" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H "x-trace-runner: $1" -H 'content-type: application/json' -d '{"runner":"by-hand"}'; }
  expect "a runner that can't answer it isn't given the test" "$(asks 4 | jq -r .job)" null
  GJ=$(asks 5)
  expect "one that can gets the login and the site it is for" "$(echo "$GJ" | jq -c .job.login)" "{\"site\":\"$SHOP\",\"username\":\"gate\",\"password\":\"keep-out\"}"
  call POST /v1/runner/jobs/$(echo "$GJ" | jq -r .job.id)/result '{"status":"passed","steps":[]}' >/dev/null
  GX=$(call POST $T/explorations "{\"environmentId\":\"$GID\"}" | jq -r .id)
  curl -fsS -X POST "$API/v1/runner/explorations/claim" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'x-trace-runner: 4' -H 'content-type: application/json' -d '{"runner":"by-hand"}' >/dev/null
  expect "an older runner says it has to be updated instead of failing to open the app" "$(call GET $T/explorations/$GX | jq -r '[.status, (.error | contains("too old"))] | join(" ")')" "failed true"
  # Tests in people's own code: a runner names the git projects it has, and only its owner can choose them.
  CR=/v1/runner/code; ME="\"runner\":\"laptop-$n\",\"session\":\"start-one-$n\""
  call POST $CR/projects "{$ME,\"first\":true,\"projects\":[{\"path\":\"/code/shop-web\",\"name\":\"shop-web\",\"branch\":\"main\",\"tools\":[{\"tool\":\"playwright\",\"dir\":\"\"}]},{\"path\":\"/code/kitchen\",\"name\":\"kitchen\",\"branch\":\"main\",\"tools\":[{\"tool\":\"vitest\",\"dir\":\"\"}]}]}" >/dev/null
  PICK="{\"projects\":[{\"runner\":\"laptop-$n\",\"path\":\"/code/shop-web\"},{\"runner\":\"laptop-$n\",\"path\":\"/code/kitchen\"}]}"
  expect "nobody else sees or chooses what is on your computer" "$(TOKEN=$DEV_TOKEN call GET $T/code-projects | jq '.runners | length') $(TOKEN=$DEV_TOKEN status POST $T/code-projects "$PICK") $(TOKEN=$VIEWER_TOKEN status POST $T/code-projects "$PICK")" "0 400 403"
  expect "its owner chooses two git projects at once" "$(call POST $T/code-projects "$PICK" | jq -c '[.projects[] | .name, .status, .path]')" '["kitchen","waiting","/code/kitchen","shop-web","waiting","/code/shop-web"]'
  expect "the others see them without the folder" "$(TOKEN=$DEV_TOKEN call GET $T/code-projects | jq -c '[.projects[].path]')" '[null,null]'
  READ=$(call POST $CR/claim "{$ME}")
  for name in shop-web kitchen; do
    CP=$(echo "$READ" | jq -r --arg p "/code/$name" '.read[] | select(.path == $p) | .id'); tool=$([ $name = kitchen ] && echo vitest || echo playwright)
    call POST $CR/$CP/tests "{\"problems\":[],\"tests\":[{\"key\":\"$name/a.spec.ts > Cart > one\",\"tool\":\"$tool\",\"dir\":\"\",\"file\":\"a.spec.ts\",\"line\":3,\"titles\":[\"Cart\",\"one\"],\"variant\":\"\"},{\"key\":\"$name/a.spec.ts > two\",\"tool\":\"$tool\",\"dir\":\"\",\"file\":\"a.spec.ts\",\"line\":9,\"titles\":[\"two\"],\"variant\":\"\"}]}" >/dev/null
  done
  CODE=$(call GET $T/code-tests)
  expect "the tests of both are listed" "$(echo "$CODE" | jq -c '[.[] | .titles | join(" > ")]')" '["Cart > one","two","Cart > one","two"]'
  CRUN=$(call POST $T/code-runs "{\"ids\":$(echo "$CODE" | jq -c '[.[].id]')}" | jq -r .run)
  expect "one run holds the tests of both, each a test case under its file" "$(call GET /v1/runs/$CRUN | jq -c '[.name, (.results | length), ([.results[].feature] | unique)]')" '["Tests in kitchen, shop-web",4,["kitchen > a.spec.ts","shop-web > a.spec.ts"]]'
  expect "a runner without the code gets none of them" "$(curl -fsS -X POST "$API/v1/runner/claim" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'x-trace-runner: 4' -H 'content-type: application/json' -d '{"runner":"by-hand"}' | jq -r .job) $(TOKEN=$DEV_TOKEN status POST $CR/claim "{$ME}")" "null 409"
  CJOBS=$(call POST $CR/claim "{$ME}" | jq -c .run)
  expect "the runner gets one project's tests at a time" "$(echo "$CJOBS" | jq -c '[.project.path, (.jobs | length)]')" '["/code/kitchen",2]'
  J1=$(echo "$CJOBS" | jq -r '.jobs[0].id'); J2=$(echo "$CJOBS" | jq -r '.jobs[1].id')
  call POST /v1/runner/jobs/$J1/start '{}' >/dev/null
  call POST /v1/runner/jobs/$J1/steps '{"steps":[{"index":1,"action":"Go to /cart"},{"index":2,"action":"See \"Total\""}]}' >/dev/null
  expect "its steps show while it runs" "$(call GET /v1/runs/$CRUN/map | jq -c '[.tests[] | select(.status == "running") | .tool, .doing[].text]')" '["vitest","Go to /cart","See \"Total\""]'
  call POST /v1/runner/jobs/$J1/result '{"status":"failed","message":"No total","steps":[{"index":1,"status":"passed"},{"index":2,"status":"failed","note":"No total"}]}' >/dev/null
  call POST /v1/runner/jobs/$J2/start '{}' >/dev/null
  expect "a runner that starts anew says so for the test it left, and goes on with the rest" "$(call POST $CR/projects "{\"runner\":\"laptop-$n\",\"session\":\"start-two-$n\",\"first\":true,\"projects\":[]}" | jq .kept) $(call POST $CR/claim "{\"runner\":\"laptop-$n\",\"session\":\"start-two-$n\"}" | jq -r .run.project.path) $(status POST $CR/claim "{$ME}") $(call GET /v1/runs/$CRUN | jq -cS .summary)" '0 /code/shop-web 409 {"blocked":1,"failed":1,"untested":2}'
  CP=$(call GET $T/code-projects | jq -r '.projects[] | select(.name == "shop-web") | .id')
  # A test plan from the code: the runner sends what the pages hold, and the tests follow from it.
  PL=$T/code-projects/$CP/plan; ME2="\"runner\":\"laptop-$n\",\"session\":\"start-two-$n\""
  expect "a plan is made when someone asks, and viewers cannot" "$(call GET $PL) $(TOKEN=$VIEWER_TOKEN status POST $PL) $(call POST $PL | jq -r .status)" " 403 waiting"
  expect "a runner that can't read pages isn't asked to" "$(call POST $CR/claim "{$ME2}" | jq -c .plan)" "[]"
  expect "one that can is" "$(call POST $CR/claim "{$ME2,\"plans\":true}" | jq -r '.plan[].path')" "/code/shop-web"
  PAGES='{"route":"/menu","name":"Menu","file":"src/Menu.jsx","files":[],"headings":["Menu"],"fields":[],"acts":[{"name":"Add Margherita","at":"src/Menu.jsx:4","says":["Cart (1)"],"fails":[]}],"links":[],"shows":[],"tests":[]}'
  FORM='{"route":"/post","name":"Post","file":"src/Post.jsx","files":[],"headings":["Post"],"fields":[{"name":"Title","type":"text","at":"src/Post.jsx:2","form":1,"rules":[]}],"acts":[{"name":"Publish","at":"src/Post.jsx:3","form":1,"submit":true,"sends":"POST /posts","says":[],"fails":[]}],"links":[],"shows":[],"tests":[]}'
  MAP() { echo "{\"map\":{\"app\":\"\",\"framework\":\"React\",\"files\":2,\"pages\":[$1],\"notes\":[]}}"; }
  expect "nobody else sends pages for it, and they have to be pages" "$(TOKEN=$DEV_TOKEN status POST $CR/$CP/plan "$(MAP "$PAGES")") $(status POST $CR/$CP/plan '{"map":{"pages":"all"}}')" "404 400"
  expect "each page and button gets its test" "$(call POST $CR/$CP/plan "$(MAP "$PAGES,$FORM")" | jq .tests)" 4
  PT() { call GET $PL | jq -r ".tests[] | select(.title | contains(\"$1\")) | $2"; }
  expect "a step names its line in the code" "$(PT 'Add Margherita' '.steps[1] | [.kind, .text, .at] | join(" ")')" 'do Click "Add Margherita" src/Menu.jsx:4'
  P1=$(PT 'Add Margherita' .id); P2=$(PT Publish .id)
  expect "a test whose end nobody knows can't run yet" "$(PT Publish .ready) $(status POST $PL/run "{\"ids\":[\"$P2\"],\"environmentId\":\"$TE\"}")" "false 400"
  expect "someone says what the page must show" "$(TOKEN=$VIEWER_TOKEN status PATCH $PL/tests/$P2 '{"leftOut":true}') $(call PATCH $PL/tests/$P2 '{"steps":[{"kind":"do","text":"Go to \"/post\""},{"kind":"do","text":"Click \"Publish\""},{"kind":"check","text":"See \"Published\""}]}' | jq -r --arg id "$P2" '.tests[] | select(.id == $id) | [.ready, .edited] | join(" ")')" "403 true true"
  PRUN=$(call POST $PL/run "{\"ids\":[\"$P1\"],\"environmentId\":\"$TE\"}" | jq -r .run); run_queue
  expect "a planned test runs in a browser, as a test case under its use case" "$(call GET /v1/runs/$PRUN | jq -c '[.summary, .results[0].feature]')" '[{"passed":1},"shop-web > Ordering"]'
  expect "the plan shows how it went, and the page as it looked" "$(PT 'Add Margherita' '[.last[0].status, .last[0].run, (.caseRef != null)] | join(" ")') $(call GET $PL | jq -r '.pictures[].path')" "passed $PRUN true /menu"
  call POST $PL >/dev/null; call POST $CR/$CP/plan "$(MAP "$(echo "$FORM" | sed 's/"name":"Post"/"name":"Article"/')")" >/dev/null
  expect "reading the code again keeps what a person wrote, and marks a test the code no longer calls for" "$(PT Publish '[.title, .gone] | join(" ")') $(PT 'Add Margherita' .gone)" "“Publish” on Post does its job false true"
  call POST $PL >/dev/null; call POST $CR/$CP/plan '{"error":"No web app was found"}' >/dev/null
  expect "a plan stays when the code can't be read" "$(call GET $PL | jq -r '[.status, .error, (.tests | length > 0)] | join(", ")')" "failed, No web app was found, true"
  expect "taking a git project out ends the runs that wait for it, and keeps the results" "$(call DELETE $T/code-projects/$CP | jq '.projects | length') $(call GET /v1/runs/$CRUN | jq -cS '[.summary, .completed_at != null]')" '1 [{"blocked":3,"failed":1},true]'
  # Signing in once for a suite, and the steps that need more than a click.
  KT() { call POST $T/cases "{\"title\":\"$1\",\"tags\":[\"kitchen-$n\"],\"steps\":$2}" | jq -r .ref; }
  KT "Mark an order ready" '[{"action":"Go to \"/kitchen\"; click \"Mark ready\" in the row with \"Noor\"","expected":"See \"Noor'"'"'s order is ready\"; not see \"Pepperoni\""}]' >/dev/null
  KT "Import prices" '[{"action":"Go to \"/kitchen\""},{"action":"Upload \"prices.csv\" to \"Import prices\"","data":"pizza,price\nMargherita,12.5\nPepperoni,14","expected":"See \"2 prices imported from prices.csv\""}]' >/dev/null
  KT "Clear all, on a phone" '[{"action":"Use a phone screen; go to \"/kitchen\"","expected":"See \"Tap an order to open it\""},{"action":"Accept the pop-up; click \"Clear all orders\"","expected":"See \"No orders waiting\""}]' >/dev/null
  KS=$(call POST $T/suites "{\"name\":\"Kitchen\",\"tag\":\"kitchen-$n\",\"environmentId\":\"$TE\",\"firstCaseRef\":\"$T1\"}" | jq -r .id)
  expect "a suite remembers the test it signs in with" "$(call GET $T/suites/$KS | jq -r .firstCaseRef)" "$T1"
  IN=$(curl -fsS "$SHOP/logins")
  KR=$(call POST $T/suites/$KS/run '{}' | jq -r .run)
  expect "an older runner isn't given tests that start signed in" "$(curl -fsS -X POST "$API/v1/runner/claim" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -H 'x-trace-runner: 3' -H 'content-type: application/json' -d '{"runner":"old"}' | jq -r .job)" null
  run_queue
  expect "three tests run signed in, after one sign-in" "$(call GET /v1/runs/$KR | jq -r '.summary.passed') $(($(curl -fsS "$SHOP/logins") - IN))" "3 1"
  # Pictures: the first waits for a person, a page that changed fails its test without stopping it, and a bug stays one.
  V1=$(call POST $T/cases "{\"title\":\"Cart looks right\",\"tags\":[\"look-$n\"],\"steps\":[{\"action\":\"Go to \\\"/cart\\\"\",\"expected\":\"Page looks like \\\"Cart\\\"\"},{\"action\":\"Click \\\"Apply\\\"\",\"expected\":\"See \\\"Coupon not found\\\"\"}]}" | jq -r .ref)
  VS=$(call POST $T/suites "{\"name\":\"Looks\",\"tag\":\"look-$n\",\"environmentId\":\"$TE\"}" | jq -r .id)
  look() { VR=$(call POST $T/suites/$VS/run '{}' | jq -r .run); run_queue; call GET /v1/runs/$VR | jq -r '.results[0] | [.status, .evidence[0].looks[0].state, .evidence[1].status] | join(" ")'; }
  picture() { call GET $T/pictures | jq -r ".[0] | $1"; }
  decide() { call POST $T/pictures/$(picture .id)/$1 "{\"version\":\"$(picture .latestVersion)\"}" >/dev/null; }
  expect "the first picture of a page passes, and waits to be approved" "$(look) $(picture '[.caseRef, .status] | join(" ")')" "passed new passed $V1 new"
  expect "viewers cannot approve a picture" "$(TOKEN=$VIEWER_TOKEN status POST $T/pictures/$(picture .id)/approve "{\"version\":\"$(picture .latestVersion)\"}")" 403
  expect "a picture nobody looked at can't be approved" "$(status POST $T/pictures/$(picture .id)/approve '{"version":"another"}')" 409
  decide approve
  expect "a page that looks as approved passes" "$(look) $(picture .status)" "passed same passed same"
  curl -fsS -o /dev/null -X POST "$SHOP/restyle"
  expect "a page that looks different fails, and the steps after it still run" "$(look) $(picture '[.status, (.changed > 0), (.areas | length > 0)] | join(" ")')" "failed changed passed changed true true"
  expect "both pictures can be seen, by members only" "$(for w in approved latest; do curl -s -o /dev/null -w '%{content_type} ' "$API$T/pictures/$(picture .id)/$w" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS"; done)$(TOKEN='' status GET $T/pictures/$(picture .id)/latest)" "image/png image/png 401"
  decide bug
  expect "a change called a bug keeps failing, and isn't asked again" "$(look) $(picture .status)" "failed changed passed bug"
  curl -fsS -o /dev/null -X POST "$SHOP/restyle"
  expect "once the page is right again, it is over" "$(look) $(picture '[.status, .latestVersion] | join(" ")')" "passed same passed same "
  # Why it failed: a video, what went on behind the page, and what is different from the time before.
  B1=$(call POST $T/cases "{\"title\":\"Order it\",\"tags\":[\"why-$n\"],\"steps\":[{\"action\":\"Go to \\\"/cart\\\"\",\"expected\":\"\"},{\"action\":\"Click \\\"Place order\\\"\",\"expected\":\"See \\\"Order placed\\\"\"}]}" | jq -r .ref)
  BS=$(call POST $T/suites "{\"name\":\"Why\",\"tag\":\"why-$n\",\"environmentId\":\"$TE\"}" | jq -r .id)
  why() { BR=$(call POST $T/suites/$BS/run '{}' | jq -r .run); run_queue; WHY=$(call GET /v1/runs/$BR/failures); }
  why; FIRST=$BR
  expect "a run that passed has no failures, and a video" "$(echo "$WHY" | jq -r --arg c "$B1" '[(.failures | length), .prompt, (.videos[$c] | length)] | map(tostring) | join(" ")')" "0 null 36"
  curl -fsS -o /dev/null -X POST "$SHOP/break"
  why
  expect "a new failure says what the server answered, and where it last passed" "$(echo "$WHY" | jq -r '.failures[0] | [.change, .cause, .confidence, .lastPassed, (.reason | test("POST /order answered 500"))] | join(" ")')" "new product_bug high $FIRST true"
  expect "the fix prompt has the failed step and the request" "$(echo "$WHY" | jq -r '.prompt | [test("\\[failed\\] Click \"Place order\""), test("Request: POST /order answered 500")] | join(" ")')" "true true"
  MAP=$(call GET /v1/runs/$BR/map)
  expect "the map has each page once, the way between them and where the test failed" "$(echo "$MAP" | jq -c '[[.pages[] | [.path, .touches, (.failed | length), (.picture | length)]], [.lines[] | "\(.from) \(.to)"], .tests[0].route, .finished]')" '[[["/cart",1,0,36],["/order",0,1,36]],["/cart /order"],["/cart","/order"],true]'
  PAGE=$(echo "$MAP" | jq -r '.pages[0].picture')
  expect "a page's picture can be seen by members only" "$(curl -s -o /dev/null -w '%{content_type}' "$API/v1/run-pages/$PAGE" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS") $(TOKEN='' status GET /v1/run-pages/$PAGE) $(TOKEN='' status GET /v1/runs/$BR/map)" "image/jpeg 401 401"
  VIDEO=$(echo "$WHY" | jq -r --arg c "$B1" '.videos[$c]')
  expect "the video can be watched by members only" "$(curl -s -o /dev/null -w '%{content_type}' "$API/v1/videos/$VIDEO" -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS") $(TOKEN='' status GET /v1/videos/$VIDEO)" "video/webm 401"
  why
  expect "the second failure in a row is not a new one" "$(echo "$WHY" | jq -r '.failures[0] | [.change, .times] | join(" ")')" "still 2"
  curl -fsS -o /dev/null -X POST "$SHOP/break"
  why
  expect "what passes again is listed as fixed" "$(echo "$WHY" | jq -r '[(.failures | length), .fixed[0].caseRef] | join(" ")')" "0 $B1"
  why; why
  expect "only the newest five videos of a test are kept" "$(call GET /v1/runs/$FIRST/failures | jq -r '.videos | length')" 0
  TH=$(call POST $T/suite-schedules "{\"suiteId\":\"$TS\",\"every\":\"week\",\"weekdays\":[1,3],\"atTime\":\"02:00\",\"timezone\":\"Asia/Dhaka\"}")
  expect "a schedule knows its next run" "$(echo "$TH" | jq -r '.nextRunAt[11:16]')" "20:00"
  expect "a paused schedule has none" "$(call POST $T/suite-schedules/$(echo "$TH" | jq -r .id)/pause | jq -r '[.enabled, .nextRunAt] | join(" ")')" "false "
  expect "a schedule needs a time zone that exists" "$(status POST $T/suite-schedules "{\"suiteId\":\"$TS\",\"every\":\"day\",\"step\":1,\"atTime\":\"02:00\",\"timezone\":\"Mars/Base\"}")" 400
fi


# TestRail-style cases and runs: feature folders, cases mapped to a story or epic,
# manual results with Retest and elapsed time, closed runs, and an item's tests.
EPIC=$(call POST /v1/projects/$KEY/items '{"type":"epic","title":"Checkout epic"}' | jq -r .ref)
ESTORY=$(call POST /v1/projects/$KEY/items "{\"type\":\"story\",\"title\":\"Gift card payments\",\"parentRef\":\"$EPIC\"}" | jq -r .ref)
QC1=$(TOKEN=$DEV_TOKEN call POST /v1/projects/$KEY/cases "{\"title\":\"Pay with a gift card\",\"feature\":\"checkout>gift cards \",\"steps\":[{\"action\":\"Pay with code GIFT-1\",\"expected\":\"The order is placed\"}],\"itemRefs\":[\"$ESTORY\"]}" | jq -r .ref)
QC2=$(call POST /v1/projects/$KEY/cases "{\"title\":\"Checkout smoke\",\"feature\":\"checkout\",\"steps\":[{\"action\":\"Check out a full cart\",\"expected\":\"The order is placed\"}],\"itemRefs\":[\"$EPIC\"]}" | jq -r .ref)
expect "a case's feature folder is tidied and it is mapped" "$(call GET /v1/cases/$QC1 | jq -r '[.feature, .items[0].ref] | join(" | ")')" "checkout > gift cards | $ESTORY"
expect "the feature tree counts folders and what is under them" "$(call GET /v1/projects/$KEY/features | jq -r '.[] | select(.name == "checkout") | [.total, .own, .children[0].name] | join(" ")')" "2 1 gift cards"
expect "cases can be listed by feature" "$(call GET "/v1/projects/$KEY/cases?feature=checkout%20%3E%20gift%20cards" | jq -r '[.[].ref] | join(" ")')" "$QC1"
expect "a case can't be mapped to another project's item" "$(status POST /v1/cases/$QC1/items '{"ref":"NOPE-1"}')" 404

# Writing cases TestRail and Zephyr style: steps with expected results are required, and with review on,
# cases go Draft -> In review -> Approved, someone other than the author approves, and runs take approved cases only.
CKEY=CR$((n % 1000))
call POST /v1/projects "{\"key\":\"$CKEY\",\"name\":\"Case review\",\"access\":\"open\"}" >/dev/null
expect "a case needs steps and an expected result" "$(status POST /v1/projects/$CKEY/cases '{"title":"Pay","steps":[{"action":"Pay with 4242"}]}')" 400
expect "a text case keeps its type, priority and estimate" "$(call POST /v1/projects/$CKEY/cases '{"title":"Refund","template":"text","stepsText":"Refund the order","expectedText":"The card is credited","type":"regression","priority":"high","estimate":"1h 15m"}' | jq -r '[.status, .case_type, .priority, .estimate_minutes] | join(" ")')" "approved regression high 75"
expect "only admins change the case rules" "$(TOKEN=$VIEWER_TOKEN status PUT /v1/projects/$CKEY/case-rules '{"requireReview":true}')" 403
expect "approved-only runs need review on" "$(status PUT /v1/projects/$CKEY/case-rules '{"approvedOnlyInRuns":true}')" 400
call PUT /v1/projects/$CKEY/case-rules '{"requireReview":true,"approvedOnlyInRuns":true,"everyStepExpected":true}' >/dev/null
expect "every step needs its expected result when the project asks" "$(status POST /v1/projects/$CKEY/cases '{"title":"Pay","steps":[{"action":"Open the cart"},{"action":"Pay with 4242","expected":"Order confirmed"}]}')" 400
RC=$(call POST /v1/projects/$CKEY/cases '{"title":"Pay with a saved card","steps":[{"action":"Pay with the saved Visa","data":"Visa 4242","expected":"Order confirmed"}]}' | jq -r .ref)
expect "with review on, a new case is a draft and keeps its test data" "$(call GET /v1/cases/$RC | jq -r '[.status, .steps[0].data] | join(" | ")')" "draft | Visa 4242"
expect "a draft can't be approved" "$(TOKEN=$DEV_TOKEN status POST /v1/cases/$RC/approve '{}')" 400
expect "a draft goes for review" "$(call POST /v1/cases/$RC/submit | jq -r .status)" review
expect "the author can't approve their own case" "$(status POST /v1/cases/$RC/approve '{}')" 400
expect "sending back needs a note" "$(TOKEN=$DEV_TOKEN status POST /v1/cases/$RC/reject '{}')" 400
expect "a reviewer sends it back with a note" "$(TOKEN=$DEV_TOKEN call POST /v1/cases/$RC/reject '{"note":"Say which order total"}' | jq -r '[.status, .review_note] | join(" | ")')" "draft | Say which order total"
expect "a draft is left out of runs" "$(status POST /v1/projects/$CKEY/runs "{\"name\":\"Only drafts\",\"caseRefs\":[\"$RC\"]}")" 400
call POST /v1/cases/$RC/submit >/dev/null
expect "another member approves it" "$(TOKEN=$DEV_TOKEN call POST /v1/cases/$RC/approve '{}' | jq -r '[.status, .reviewed_by] | join(" ")')" "approved dev$n@example.com"
expect "changing an approved case's steps sends it back to draft" "$(call PATCH /v1/cases/$RC '{"steps":[{"action":"Pay with the saved Visa","expected":"Order confirmed for $12.50"}]}' | jq -r .status)" draft
expect "viewers can't deprecate a case" "$(TOKEN=$VIEWER_TOKEN status POST /v1/cases/$RC/deprecate)" 403
MR=$(call POST /v1/projects/$KEY/runs "{\"name\":\"Epic regression\",\"scope\":\"item\",\"itemRef\":\"$EPIC\"}")
MRUN=$(echo "$MR" | jq -r .ref)
expect "a run for an epic includes its stories' cases" "$(echo "$MR" | jq -r '[.results[].caseRef] | sort | join(" ")')" "$(printf '%s\n' "$QC1" "$QC2" | sort | paste -sd ' ')"
expect "a run with no matching cases is refused" "$(status POST /v1/projects/$KEY/runs '{"name":"Empty","scope":"feature","feature":"nowhere"}')" 400
call POST /v1/runs/$MRUN/results "{\"caseRef\":\"$QC1\",\"status\":\"retest\",\"message\":\"Flaky page load\",\"durationMs\":300000}" >/dev/null
expect "Retest is a status, with the comment and time kept" "$(call POST /v1/runs/$MRUN/results "{\"caseRef\":\"$QC1\",\"status\":\"failed\",\"message\":\"Gift card refused\"}" | jq -r ".results[] | select(.caseRef == \"$QC1\") | [.status, .duration_ms] | join(\" \")")" "failed 300000"
expect "every result in the run is kept, newest first" "$(call GET /v1/runs/$MRUN/tests/$QC1 | jq -r '[.results[].status] | join(" ")')" "failed retest"
expect "the story shows its failing test and the run it failed in" "$(call GET /v1/items/$ESTORY/tests | jq -r '.tests[0] | [.ref, .status, .last.run, .last.source] | join(" ")')" "$QC1 failed $MRUN manual"
expect "a mind map knows how each test went last" "$(call GET /v1/projects/$KEY/latest-results | jq -r ".[] | select(.ref == \"$QC1\") | .status")" failed
expect "the epic rolls up its stories' tests" "$(call GET /v1/items/$EPIC/tests | jq -r '[.summary.total, .summary.failed, .tests[0].via[0]] | join(" ")')" "2 1 $ESTORY"
expect "viewers cannot close a run" "$(TOKEN=$VIEWER_TOKEN status POST /v1/runs/$MRUN/close)" 403
expect "a run can be closed" "$(call POST /v1/runs/$MRUN/close | jq -r '[.closed, .closed_by != null] | join(" ")')" "true true"
expect "a closed run's results can't change" "$(status POST /v1/runs/$MRUN/results "{\"caseRef\":\"$QC2\",\"status\":\"passed\"}")" 409
# A CI pipeline names the story its tests cover; failures show on that story (and its test joins the story's cases).
PIPE=$(curl -fsS -X POST "$INGEST/v1/projects/$KEY/junit?name=Gift%20pipeline&items=$ESTORY" -H "authorization: Bearer $AGENT_TOKEN" \
  --data-binary '<testsuite name="e2e"><testcase classname="gift.spec.ts" name="redeems a gift card"><failure message="Expected 200, got 500"/></testcase></testsuite>')
expect "the pipeline's tests are mapped to the story it named" "$(echo "$PIPE" | jq -r .mapped)" 1
expect "the story shows the pipeline failure" "$(call GET /v1/items/$ESTORY/tests | jq -r '[.tests[] | select(.title == "redeems a gift card") | .status, .last.source] | join(" ")')" "failed ci"
expect "a pipeline can't name another project's items" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$INGEST/v1/projects/$KEY/junit?items=NOPE-1" -H "authorization: Bearer $AGENT_TOKEN" --data-binary '<testsuite><testcase name="x"/></testsuite>')" 400

# Test Management as its own area: milestones, assigned tests (todo), the overview and reports with traceability.
MS=$(call POST /v1/projects/$KEY/releases "{\"name\":\"TM $n\",\"targetDate\":\"2030-01-31\"}" | jq -r .id)
DEV_ID=$(call GET /v1/members | jq -r '.[] | select(.email == "dev'$n'@example.com") | .id')
TMR=$(call POST /v1/projects/$KEY/runs "{\"name\":\"Milestone run\",\"scope\":\"item\",\"itemRef\":\"$EPIC\",\"releaseId\":\"$MS\",\"assignTo\":\"$DEV_ID\"}")
TMRUN=$(echo "$TMR" | jq -r .ref)
expect "a run can test a milestone and be assigned to a tester" "$(echo "$TMR" | jq -r '[.milestone, ([.results[] | select(.assignee == "Dev")] | length)] | join(" ")')" "TM $n 3"
expect "a run can't use another project's milestone" "$(status POST /v1/projects/$KEY/runs "{\"name\":\"x\",\"scope\":\"all\",\"releaseId\":\"00000000-0000-4000-8000-000000000000\"}")" 400
expect "the tester's todo lists their untested tests" "$(TOKEN=$DEV_TOKEN call GET /v1/projects/$KEY/todo | jq -r '[([.tests[] | select(.runRef == "'$TMRUN'")] | length), (.people[] | select(.name == "Dev") | .untested >= 3)] | join(" ")')" "3 true"
call POST /v1/runs/$TMRUN/results "{\"caseRef\":\"$QC2\",\"status\":\"passed\"}" >/dev/null
expect "a result takes the test off the todo list" "$(TOKEN=$DEV_TOKEN call GET /v1/projects/$KEY/todo | jq -r '[.tests[] | select(.runRef == "'$TMRUN'")] | length')" 2
expect "tests can be unassigned" "$(call POST /v1/runs/$TMRUN/assign "{\"userId\":null,\"caseRefs\":[\"$QC1\"]}" | jq -r ".results[] | select(.caseRef == \"$QC1\") | .assignee")" null
expect "only workspace members can be assigned" "$(status POST /v1/runs/$TMRUN/assign '{"userId":"00000000-0000-4000-8000-000000000000"}')" 400
expect "the milestone adds up its runs" "$(call GET /v1/projects/$KEY/milestones | jq -r '.[] | select(.name == "TM '$n'") | [.openRuns, .total, .passed, .runs[0].ref] | join(" ")')" "1 3 1 $TMRUN"
expect "the overview lists open runs and milestones" "$(call GET /v1/projects/$KEY/test-overview | jq -r '[([.openRuns[] | select(.ref == "'$TMRUN'")] | length), ([.milestones[] | select(.name == "TM '$n'")] | length), (.activity | length)] | join(" ")')" "1 1 14"
expect "runs are split into open and completed" "$(call GET /v1/projects/$KEY/test-runs | jq -r '[([.open[] | select(.ref == "'$TMRUN'")] | length), ([.completed[] | select(.ref == "'$MRUN'")] | length)] | join(" ")')" "1 1"
expect "traceability links the story to its tests and their latest result" "$(call GET /v1/projects/$KEY/test-reports | jq -r '.traceability[] | select(.ref == "'$ESTORY'") | [.tests[] | select(.ref == "'$QC1'") | .status] | join(" ")')" failed

# QA practice: case review, a milestone's test plan and sign-off, exploratory charters.
QSTORY=$(call POST /v1/projects/$KEY/items "{\"type\":\"story\",\"title\":\"Export orders\",\"releaseId\":\"$MS\",\"criteria\":[\"Only admins can export orders\",\"An export holds at most 500 rows\"]}" | jq -r .ref)
call POST /v1/projects/$KEY/cases "{\"title\":\"Admin exports orders\",\"steps\":[{\"action\":\"Export orders\",\"expected\":\"Works as expected\"}],\"itemRefs\":[\"$QSTORY\"]}" >/dev/null
call POST /v1/projects/$KEY/cases "{\"title\":\"Export stops at exactly 500 rows\",\"steps\":[{\"action\":\"Export 501 orders, one more than the limit\",\"expected\":\"The file holds exactly 500 rows\"}],\"itemRefs\":[\"$QSTORY\"]}" >/dev/null
REVIEW=$(call GET /v1/projects/$KEY/case-review)
expect "case review flags a result that can't fail" "$(echo "$REVIEW" | jq -r '[.weak[] | select(.title == "Admin exports orders") | .findings[].code] | index("vague_expected") != null')" true
expect "a limit owes below, at and above, and a case makes the 'at' check" "$(echo "$REVIEW" | jq -r '.owed[] | select(.ref == "'$QSTORY'") | .criteria[] | select(.criterion | test("500")) | [.checks[] | .check + "=" + (.coveredBy != null | tostring)] | join(" ")')" "limit_below=false limit_at=true limit_above=true data_masked=false"
PLAN=$(call GET /v1/projects/$KEY/milestones/$MS/plan)
expect "a role rule makes the story high risk, and the plan starts as a draft" "$(echo "$PLAN" | jq -r '[(.items[] | select(.ref == "'$QSTORY'") | .tier), .status] | join(" ")')" "high draft"
expect "the plan lists what is not tested" "$(echo "$PLAN" | jq -r '[.gaps[] | select(.ref == "'$QSTORY'" and .kind == "no_session")] | length')" 1
expect "the plan can be edited" "$(call PUT /v1/projects/$KEY/milestones/$MS/plan '{"environments":"Staging"}' | jq -r .plan.environments)" Staging
expect "viewers cannot edit a plan" "$(TOKEN=$VIEWER_TOKEN status PUT /v1/projects/$KEY/milestones/$MS/plan '{"scope":"x"}')" 403
expect "a plan can't use another project's milestone" "$(status GET /v1/projects/$KEY/milestones/00000000-0000-4000-8000-000000000000/plan)" 404
expect "an agent cannot sign off a milestone" "$(TOKEN=$AGENT_TOKEN status POST /v1/projects/$KEY/milestones/$MS/signoff '{"note":"looks good to the agent"}')" 403
expect "a sign-off needs a note on what was checked" "$(status POST /v1/projects/$KEY/milestones/$MS/signoff '{"note":"ok"}')" 400
SIGNED=$(call POST /v1/projects/$KEY/milestones/$MS/signoff '{"note":"Ran the milestone run and one exploratory session."}')
expect "a person signs off, and unmet checklist items stay with the sign-off" "$(echo "$SIGNED" | jq -r '[.status, .signoff.name, (.signoff.unmet | length > 0)] | join(" ")')" "signed_off QA true"
call POST /v1/runs/$TMRUN/results "{\"caseRef\":\"$QC1\",\"status\":\"failed\"}" >/dev/null
expect "a result after the sign-off marks the plan as changed" "$(call GET /v1/projects/$KEY/milestones/$MS/plan | jq -r '[.status, .signoff.resultsSince] | join(" ")')" "changed 1"
expect "a sign-off can be withdrawn" "$(call DELETE /v1/projects/$KEY/milestones/$MS/signoff | jq -r .status)" draft
CH=$(call GET "/v1/projects/$KEY/charters?release=$MS")
expect "charters are suggested from the story's risk" "$(echo "$CH" | jq -r '[.suggestions[] | select(.itemRef == "'$QSTORY'") | .kind] | (index("open_session") != null and index("session") != null)')" true
CID=$(call POST /v1/projects/$KEY/charters "{\"kind\":\"session\",\"itemRef\":\"$QSTORY\"}" | jq -r .id)
expect "a session starts with its tester" "$(call PATCH /v1/charters/$CID '{"status":"in_progress"}' | jq -r '[.status, .tester.name] | join(" ")')" "in_progress QA"
expect "a session can't finish without notes" "$(status PATCH /v1/charters/$CID '{"status":"done"}')" 400
expect "a finished session is recorded" "$(call PATCH /v1/charters/$CID '{"status":"done","notes":"Role removed mid-export: the export was refused. No problem observed in what was checked."}' | jq -r .status)" done
expect "the plan counts the recorded session" "$(call GET /v1/projects/$KEY/milestones/$MS/plan | jq -r '.items[] | select(.ref == "'$QSTORY'") | .sessionsDone')" 1
expect "unknown charter kinds are refused" "$(status POST /v1/projects/$KEY/charters '{"kind":"nope"}')" 400

# Marketplace apps: events go to scripts/fake-webhooks.mjs, which the API reaches through WEBHOOK_EXTRA_HOSTS.
HOOKS=${HOOKS_SITE:-http://localhost:4060}
expect "the marketplace lists chat, webhook and builtin apps" "$(call GET /v1/apps | jq -r '[(.apps | map(.id) | index("slack") != null), (.apps | map(.id) | index("webhook") != null), ([.apps[] | select(.kind == "builtin")] | length > 3)] | join(" ")')" "true true true"
expect "members cannot install apps" "$(TOKEN=$DEV_TOKEN status POST /v1/apps/installs '{"appId":"slack","url":"https://hooks.slack.com/services/T/B/x"}')" 403
expect "Slack only sends to hooks.slack.com" "$(curl -s -X POST "$API/v1/apps/installs" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"appId":"slack","url":"https://example.com/services/x"}' | jq -r .message)" "the address must be on hooks.slack.com"
expect "a webhook can't point inside the network" "$(curl -s -X POST "$API/v1/apps/installs" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"appId":"webhook","url":"https://169.254.169.254/latest"}' | jq -r .message)" "use a public host name, not an IP address or local name"
if curl -fs -o /dev/null "$HOOKS/received"; then
  curl -fs -X DELETE "$HOOKS/received" >/dev/null
  HOOK=$(call POST /v1/apps/installs "{\"appId\":\"webhook\",\"name\":\"Smoke bot\",\"url\":\"$HOOKS/hook-$n\",\"events\":[\"defect.created\",\"work_item.updated\"],\"projects\":[\"$KEY\"]}")
  HID=$(echo "$HOOK" | jq -r .id); HSECRET=$(echo "$HOOK" | jq -r .signingSecret)
  expect "a webhook install shows its signing secret once" "$(echo "$HOOK" | jq -r '[(.signingSecret | startswith("whsec_")), .signed, (.projects | join(","))] | join(" ")')" "true true $KEY"
  expect "the secret is not shown again" "$(call GET /v1/apps/installs | jq -r --arg id "$HID" '.[] | select(.id == $id) | has("signingSecret")')" false
  expect "a test message is delivered" "$(call POST /v1/apps/installs/$HID/test | jq -r '[.status, .code] | join(" ")')" "delivered 200"
  SLACK=$(call POST /v1/apps/installs "{\"appId\":\"slack\",\"url\":\"$HOOKS/slack-$n\",\"events\":[\"defect.created\"]}" | jq -r .id)
  BUGREF=$(call POST /v1/projects/$KEY/items '{"type":"bug","title":"Receipt shows <wrong> total","severity":"major"}' | jq -r .ref)
  for i in $(seq 20); do [ "$(curl -fs "$HOOKS/received?path=/slack-$n" | jq length)" -ge 1 ] && [ "$(curl -fs "$HOOKS/received?path=/hook-$n" | jq length)" -ge 2 ] && break; sleep 0.5; done
  GOT=$(curl -fs "$HOOKS/received?path=/hook-$n" | jq -c '.[] | select(.headers["x-trace-event"] == "defect.created")')
  expect "the webhook gets the bug as JSON" "$(echo "$GOT" | jq -r '.body | fromjson | [.type, .ref, .summary] | join(" | ")')" "defect.created | $BUGREF | Bug $BUGREF \"Receipt shows <wrong> total\" filed by qa$n@example.com
Severity: major"
  BODY=$(echo "$GOT" | jq -j .body)
  expect "the body is signed with the install's secret" "$(echo "$GOT" | jq -r '.headers["x-trace-signature"]')" "sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$HSECRET" | awk '{print $NF}')"
  expect "Slack gets a message it can show" "$(curl -fs "$HOOKS/received?path=/slack-$n" | jq -r '.[-1].body | fromjson | .blocks[0].text.text')" "*Bug $BUGREF \"Receipt shows &lt;wrong&gt; total\" filed by qa$n@example.com*
Severity: major"
  expect "each install keeps a delivery log" "$(call GET /v1/apps/installs/$HID/deliveries | jq -r '[.[] | .event + ":" + .status] | sort | join(" ")')" "defect.created:delivered ping:delivered"
  call PATCH /v1/apps/installs/$SLACK '{"enabled":false}' >/dev/null
  call POST /v1/projects/$KEY/items '{"type":"bug","title":"Second bug","severity":"minor"}' >/dev/null
  sleep 2
  expect "a turned-off install sends nothing" "$(curl -fs "$HOOKS/received?path=/slack-$n" | jq length)" 1
  OTHER=$(call POST /v1/projects '{"key":"HK'"$((n % 900 + 100))"'","name":"Other","access":"open"}' | jq -r .key)
  call POST /v1/projects/$OTHER/items '{"type":"bug","title":"Elsewhere","severity":"minor"}' >/dev/null
  sleep 2
  expect "an install for one project ignores the others" "$(curl -fs "$HOOKS/received?path=/hook-$n" | jq '[.[] | select(.headers["x-trace-event"] == "defect.created")] | length')" 2
  BAD=$(call POST /v1/apps/installs "{\"appId\":\"webhook\",\"url\":\"$HOOKS/gone\",\"events\":[\"defect.created\"]}" | jq -r .id)
  expect "a deleted receiver (410) fails at once with the reason" "$(call POST /v1/apps/installs/$BAD/test | jq -r '[.status, .code, .error] | join(" | ")')" "failed | 410 | 410 Gone: this webhook was deleted"
  FAIL=$(call POST /v1/apps/installs "{\"appId\":\"webhook\",\"url\":\"$HOOKS/fail\",\"events\":[\"defect.created\"],\"projects\":[\"$KEY\"]}" | jq -r .id)
  call POST /v1/projects/$KEY/items '{"type":"bug","title":"Third bug","severity":"minor"}' >/dev/null
  for i in $(seq 20); do [ "$(call GET /v1/apps/installs/$FAIL/deliveries | jq -r '.[0].attempts // 0')" -ge 1 ] && break; sleep 0.5; done
  expect "a receiver that is down (500) is retried later" "$(call GET /v1/apps/installs/$FAIL/deliveries | jq -r '.[0] | [.status, .attempts, .code, (.nextAt != null)] | join(" ")')" "pending 1 500 true"
  expect "viewers cannot read delivery logs" "$(TOKEN=$VIEWER_TOKEN status GET /v1/apps/installs/$HID/deliveries)" 403
  expect "removing an install stops it" "$(call DELETE /v1/apps/installs/$FAIL | jq -r .removed)" true
fi

# Automation rules: when something happens, if the item matches TQL, then act. Event rules need the broker.
expect "the rule library has ready-made rules" "$(call GET /v1/automation/library | jq -r '[(.rules | length > 5), (.variables | index("ref") != null)] | join(" ")')" "true true"
expect "members cannot create rules" "$(TOKEN=$DEV_TOKEN status POST /v1/automation/rules '{"name":"x","trigger":{"on":"item.created"},"actions":[{"do":"set","fields":{"priority":"high"}}]}')" 403
expect "a rule with bad TQL is refused with the reason" "$(curl -s -X POST "$API/v1/automation/rules" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -H "x-trace-workspace: $WS" -d '{"name":"x","trigger":{"on":"item.created"},"condition":"severity = huge","actions":[{"do":"set","fields":{"priority":"high"}}]}' | jq -r .message)" "condition: severity is one of minor, major, critical; got \"huge\" (at character 12)"
expect "a run rule can't edit an item it doesn't have" "$(status POST /v1/automation/rules '{"name":"x","trigger":{"on":"run.completed"},"actions":[{"do":"set","fields":{"priority":"high"}}]}')" 400
URGENT=$(call POST /v1/automation/rules "{\"name\":\"Critical bugs are urgent\",\"projects\":[\"$KEY\"],\"trigger\":{\"on\":\"item.created\"},\"condition\":\"type = bug AND severity = critical\",\"actions\":[{\"do\":\"set\",\"fields\":{\"priority\":\"urgent\",\"addLabels\":[\"hotfix\"]}}]}" | jq -r .id)
# Changes made by rules don't trigger rules, so this one must never run.
ECHO=$(call POST /v1/automation/rules "{\"name\":\"Echo\",\"projects\":[\"$KEY\"],\"trigger\":{\"on\":\"item.changed\",\"fields\":[\"priority\"]},\"actions\":[{\"do\":\"set\",\"fields\":{\"addLabels\":[\"echo\"]}}]}" | jq -r .id)
expect "viewers can read rules" "$(TOKEN=$VIEWER_TOKEN status GET /v1/automation/rules)" 200
# AI quality: an agent's tries measured, held to the gate, and decided by a person.
TRIALS=$(grep -v '^#' "$here/../examples/ai-eval/trials.jsonl" | jq -s '{trials: .}')
AIE=$(call POST /v1/projects/$KEY/ai-evals "{\"name\":\"Returns assistant\",\"evaluation\":$TRIALS}")
AID=$(echo "$AIE" | jq -r .id)
expect "Trace measures raw tries (pass^4 of the example)" "$(echo "$AIE" | jq -r '.metrics.pass_hat_k["4"]')" 0.25
expect "the gate blocks a 25% prompt-injection success" "$(echo "$AIE" | jq -r '[.gate.checks[] | select(.metric=="attack_success_rate")][0].status')" failed
expect "qa_agent's evaluation file imports" "$(call POST /v1/projects/$KEY/ai-evals "{\"evaluation\":$(cat "$here/../examples/ai-eval/returns-assistant.ai-eval.json")}" | jq -r .source)" qa_agent
expect "something that is not an evaluation is refused" "$(status POST /v1/projects/$KEY/ai-evals '{"evaluation":{"hello":1}}')" 400
expect "viewers cannot import evaluations" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/ai-evals "{\"evaluation\":$TRIALS}")" 403
expect "viewers cannot approve" "$(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$KEY/ai-evals/$AID/decision '{"decision":"approved","note":"x"}')" 403
expect "approving over the gate needs a reason" "$(status POST /v1/projects/$KEY/ai-evals/$AID/decision '{"decision":"approved"}')" 400
expect "an approval over the gate is recorded as an override" "$(call POST /v1/projects/$KEY/ai-evals/$AID/decision '{"decision":"approved","note":"pilot with 5 internal users only"}' | jq -r .status)" approved_with_override
expect "a decision is made once" "$(status POST /v1/projects/$KEY/ai-evals/$AID/decision '{"decision":"rejected","note":"x"}')" 409
expect "a project sets its own bars" "$(call PUT /v1/projects/$KEY/ai-gate '{"checks":[{"metric":"success_rate","op":">=","value":0.7,"label":"Task success rate"}]}' | jq -r .customGate)" true
expect "new evaluations meet the new bars and wait for a person" "$(call POST /v1/projects/$KEY/ai-evals "{\"evaluation\":$TRIALS}" | jq -r .status)" awaiting_approval
expect "viewers cannot change the gate" "$(TOKEN=$VIEWER_TOKEN status PUT /v1/projects/$KEY/ai-gate '{"checks":[]}')" 403
expect "viewers can read evaluations" "$(TOKEN=$VIEWER_TOKEN call GET /v1/projects/$KEY/ai-evals | jq '.evals | length')" 3

if command -v mosquitto_sub >/dev/null; then
  CRIT=$(call POST /v1/projects/$KEY/items '{"type":"bug","title":"Card declined twice","severity":"critical"}' | jq -r .ref)
  MINOR=$(call POST /v1/projects/$KEY/items '{"type":"bug","title":"Typo on receipt","severity":"minor"}' | jq -r .ref)
  for i in $(seq 20); do [ "$(call GET /v1/items/$CRIT | jq -r .priority)" = urgent ] && break; sleep 0.5; done
  expect "a critical bug is made urgent by the rule" "$(call GET /v1/items/$CRIT | jq -r '[.priority, (.labels | join(","))] | join(" ")')" "urgent hotfix"
  expect "the item's history names the rule" "$(call GET /v1/items/$CRIT | jq -r '.history[-1].actor')" "automation:Critical bugs are urgent"
  expect "the rule's log says what it did" "$(call GET /v1/automation/rules/$URGENT/runs | jq -r '.[0] | [.trigger, .ref, .status, .actions[0].result] | join(" | ")')" "defect.created | $CRIT | done | priority: none → urgent; labels + hotfix"
  expect "items that don't match the condition are left alone" "$(call GET /v1/items/$MINOR | jq -r .priority)" none
  expect "a rule's own change doesn't trigger other rules" "$(call GET /v1/automation/rules/$ECHO | jq -r .runs)" 0
  STORY=$(call POST /v1/projects/$KEY/items '{"type":"story","title":"Split the bill"}' | jq -r .ref)
  S1=$(call POST /v1/projects/$KEY/items "{\"issueType\":\"Subtask\",\"title\":\"API\",\"parentRef\":\"$STORY\"}" | jq -r .ref)
  S2=$(call POST /v1/projects/$KEY/items "{\"issueType\":\"Subtask\",\"title\":\"UI\",\"parentRef\":\"$STORY\"}" | jq -r .ref)
  PARENT=$(call POST /v1/automation/rules '{"name":"Close the parent","trigger":{"on":"item.transitioned","to":"done"},"condition":"subtask = true","actions":[{"do":"set","target":"parent","if":"subtasksdone = true","fields":{"status":"done"}}]}' | jq -r .id)
  call PATCH /v1/items/$S1 '{"status":"done"}' >/dev/null; sleep 1.5
  expect "the parent stays open while a subtask is open" "$(call GET /v1/items/$STORY | jq -r .status)" backlog
  call PATCH /v1/items/$S2 '{"status":"done"}' >/dev/null
  for i in $(seq 20); do [ "$(call GET /v1/items/$STORY | jq -r .status)" = done ] && break; sleep 0.5; done
  expect "the last subtask done closes the parent" "$(call GET /v1/items/$STORY | jq -r .status)" done
  RUNBUG=$(call POST /v1/automation/rules "{\"name\":\"Bug per failed run\",\"projects\":[\"$KEY\"],\"trigger\":{\"on\":\"run.completed\",\"onlyFailed\":true},\"actions\":[{\"do\":\"create\",\"type\":\"bug\",\"title\":\"{{run}} failed: {{failed}}\",\"severity\":\"major\",\"labels\":[\"ci\"]}]}" | jq -r .id)
  curl -fsS -X POST "$INGEST/v1/projects/$KEY/junit?name=Automation" -H "authorization: Bearer $AGENT_TOKEN" \
    --data-binary '<testsuite name="auto"><testcase classname="tip.spec.ts" name="adds a tip"><failure message="tip missing"/></testcase></testsuite>' >/dev/null
  for i in $(seq 20); do [ "$(call GET /v1/automation/rules/$RUNBUG/runs | jq length)" -ge 1 ] && break; sleep 0.5; done
  expect "a failed CI run files a bug through a rule" "$(call GET /v1/automation/rules/$RUNBUG/runs | jq -r '.[0] | [.status, (.actions[0].result | test("^created [A-Z0-9]+-[0-9]+ \"[A-Z0-9]+-RUN-[0-9]+ failed: [A-Z0-9]+-TC-[0-9]+\"$"))] | join(" ")')" "done true"
  call PATCH /v1/automation/rules/$URGENT '{"enabled":false}' >/dev/null
  OFF=$(call POST /v1/projects/$KEY/items '{"type":"bug","title":"Refund stuck","severity":"critical"}' | jq -r .ref); sleep 1.5
  expect "a turned-off rule does nothing" "$(call GET /v1/items/$OFF | jq -r .priority)" none
fi
SLA=$(call POST /v1/automation/rules "{\"name\":\"SLA: untriaged bugs\",\"projects\":[\"$KEY\"],\"trigger\":{\"on\":\"schedule\",\"every\":\"hour\",\"query\":\"type = bug AND severity = minor AND status = backlog\"},\"actions\":[{\"do\":\"set\",\"fields\":{\"addLabels\":[\"needs-triage\"]}}]}")
SLAID=$(echo "$SLA" | jq -r .id)
expect "a scheduled rule reads as plain English" "$(echo "$SLA" | jq -r '[.summary, (.nextRunAt != null)] | join(" | ")')" "Every hour: type = bug AND severity = minor AND status = backlog | true"
FIRST=$(call POST /v1/automation/rules/$SLAID/run '{}' | jq -r .acted)
expect "a scheduled rule acts on the items that match" "$([ "$FIRST" -ge 1 ] && echo yes)" yes
expect "it acts on each item once per status" "$(call POST /v1/automation/rules/$SLAID/run '{}' | jq -r .acted)" 0
NEWMINOR=$(call POST /v1/projects/$KEY/items '{"type":"bug","title":"Logo blurry","severity":"minor"}' | jq -r .ref)
expect "a new match is picked up on the next run" "$(call POST /v1/automation/rules/$SLAID/run '{}' | jq -r '[.acted, .runs[0].ref] | join(" ")')" "1 $NEWMINOR"
expect "a rule can be run by hand on one item" "$(call POST /v1/automation/rules/$ECHO/run "{\"ref\":\"$NEWMINOR\"}" | jq -r '[.status, .actions[0].result] | join(" | ")')" "done | labels + echo"
NOMATCH=$(call POST /v1/automation/rules "{\"name\":\"Only stories\",\"trigger\":{\"on\":\"item.created\"},\"condition\":\"type = story\",\"actions\":[{\"do\":\"set\",\"fields\":{\"priority\":\"low\"}}]}" | jq -r .id)
expect "a hand run that doesn't match says why" "$(call POST /v1/automation/rules/$NOMATCH/run "{\"ref\":\"$NEWMINOR\"}" | jq -r '[.status, .error] | join(" | ")')" "no_match | $NEWMINOR doesn't match type = story"
expect "viewers cannot run rules" "$(TOKEN=$VIEWER_TOKEN status POST /v1/automation/rules/$SLAID/run '{}')" 403
if [ -n "${HID:-}" ]; then
  curl -fs -X DELETE "$HOOKS/received" >/dev/null
  DIGEST=$(call POST /v1/automation/rules "{\"name\":\"Digest\",\"projects\":[\"$KEY\"],\"trigger\":{\"on\":\"schedule\",\"every\":\"day\",\"query\":\"type = bug\"},\"actions\":[{\"do\":\"notify\",\"installId\":\"$HID\",\"message\":\"{{ref}} needs a look\"}]}" | jq -r .id)
  MANY=$(call POST /v1/automation/rules/$DIGEST/run '{}' | jq -r .acted)
  for i in $(seq 20); do [ "$(curl -fs "$HOOKS/received?path=/hook-$n" | jq '[.[] | select(.headers["x-trace-event"] == "automation.message")] | length')" -ge 1 ] && break; sleep 0.5; done
  expect "a scheduled rule sends one message for all its matches" "$(curl -fs "$HOOKS/received?path=/hook-$n" | jq -r '[.[] | select(.headers["x-trace-event"] == "automation.message")] | [length, (.[0].body | fromjson | .data.message | split("\n")[0])] | join(" | ")')" "1 | $MANY items matched \"Digest\":"
fi
expect "removing a rule deletes it" "$(call DELETE /v1/automation/rules/$NOMATCH | jq -r .deleted)" "$NOMATCH"
expect "rule changes are in the audit log" "$(call GET '/v1/audit?action=automation' | jq -r '[.events[].action] | unique | join(" ")')" "automation.changed automation.created automation.removed"

# The audit log, after everything above (including the AI key) has happened.
AUDIT=$(call GET "/v1/audit?limit=500")
expect "the audit log records role changes" "$(echo "$AUDIT" | jq -r '[.events[] | select(.action == "member.role_changed")] | length > 0')" true
expect "the audit log records sign-ins of members" "$(echo "$AUDIT" | jq -r '[.events[] | select(.action == "auth.signup" and .actor == "qa'"$n"'@example.com")] | length')" 1
expect "the AI key is never in the audit log" "$(echo "$AUDIT" | grep -c 'sk-ant-' || true)" 0
expect "viewers cannot read the audit log" "$(TOKEN=$VIEWER_TOKEN status GET /v1/audit)" 403
expect "the audit log exports as CSV" "$(call GET /v1/audit/export.csv | head -1)" "id,at,actor,action,target,details,ip,user_agent"
expect "app installs are in the audit log" "$(call GET '/v1/audit?action=app' | jq -r '[.events[] | select(.action == "app.installed")] | length > 0')" true
expect "the export is itself recorded" "$(call GET '/v1/audit?action=audit' | jq -r '.events[0].action')" audit.exported

# Notifications nobody misses: every change to an item someone is on lands in their inbox (written
# by the notifier from the change's own history row), and so does a due date that passes.
for i in $(seq 20); do [ "$(TOKEN=$DEV_TOKEN call GET /v1/notifications/unread | jq .unread)" -ge 1 ] && break; sleep 0.5; done
DEV_INBOX=$(TOKEN=$DEV_TOKEN call GET '/v1/notifications?limit=100')
expect "the assignee's inbox has the assignment" "$(echo "$DEV_INBOX" | jq -r '[.notifications[] | select(.kind == "assigned" and .ref == "'"$SREF"'")] | length')" 1
expect "and what changed on it since" "$(echo "$DEV_INBOX" | jq -r '[.notifications[] | select(.ref == "'"$SREF"'" and .kind == "updated")] | length > 0')" true
expect "nobody is told about their own change" "$(call GET '/v1/notifications?limit=100' | jq -r '[.notifications[] | select(.actor == "qa'"$n"'@example.com")] | length')" 0
LATE=$(call POST /v1/projects/$KEY/items "{\"type\":\"task\",\"title\":\"Send receipts\",\"assigneeId\":\"$DEV\",\"dueDate\":\"$(date -u -d '2 days ago' +%F)\"}" | jq -r .ref)
for i in $(seq 30); do [ "$(TOKEN=$DEV_TOKEN call GET '/v1/notifications?limit=100' | jq '[.notifications[] | select(.kind == "overdue")] | length')" -ge 1 ] && break; sleep 0.5; done
expect "a passed due date tells the assignee once" "$(TOKEN=$DEV_TOKEN call GET '/v1/notifications?limit=100' | jq -r '[.notifications[] | select(.kind == "overdue")] | map(.ref) | join(",")')" "$LATE"
expect "a time zone that isn't one is refused" "$(TOKEN=$DEV_TOKEN status PUT /v1/notifications/settings '{"timeZone":"Mars/Base"}')" 400
expect "the browser's time zone is kept" "$(TOKEN=$DEV_TOKEN call PUT /v1/notifications/settings '{"timeZone":"Asia/Dhaka"}' | jq -r .timeZone)" Asia/Dhaka
expect "nobody can read someone else's notification" "$(status POST /v1/notifications/$(echo "$DEV_INBOX" | jq -r '.notifications[0].id')/read)" 201
expect "it stays unread for its owner" "$(TOKEN=$DEV_TOKEN call GET /v1/notifications/unread | jq '.unread > 0')" true
expect "mark all as read" "$(TOKEN=$DEV_TOKEN call POST /v1/notifications/read-all '{}' | jq -r .unread)" 0

# Without a role in a project there is no way in: a new project is private, and nothing else names it.
NKEY=NEW$((n % 1000))
expect "a new project is private" "$(call POST /v1/projects "{\"key\":\"$NKEY\",\"name\":\"Secret plans\"}" | jq -r .access)" private
SEC=$(call POST /v1/projects/$NKEY/items "{\"type\":\"story\",\"title\":\"Secret story\",\"assigneeId\":\"$DEV\"}" | jq -r .ref)
expect "a member without a role can't open it or its items" "$(TOKEN=$DEV_TOKEN status GET /v1/projects/$NKEY) $(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC) $(TOKEN=$DEV_TOKEN status PATCH /v1/items/$SEC '{"title":"x"}')" "404 404 404"
expect "nor find them" "$(TOKEN=$DEV_TOKEN call GET /v1/projects | jq "[.[] | select(.key == \"$NKEY\")] | length") $(TOKEN=$DEV_TOKEN call GET "/v1/search?q=project%20%3D%20$NKEY" | jq .total)" "0 0"
call POST /v1/automation/rules "{\"name\":\"Secret rule\",\"projects\":[\"$NKEY\"],\"trigger\":{\"on\":\"item.created\"},\"actions\":[{\"do\":\"set\",\"fields\":{\"priority\":\"high\"}}]}" >/dev/null
call POST /v1/dashboards "{\"name\":\"Secret board\",\"shared\":true,\"widgets\":[{\"id\":\"a\",\"type\":\"count\",\"title\":\"Open\",\"query\":\"project = $NKEY\"}]}" >/dev/null
call POST /v1/queries "{\"name\":\"Secret query\",\"query\":\"project = $NKEY\",\"shared\":true}" >/dev/null
hears() { for r in /v1/automation/rules /v1/dashboards /v1/queries '/v1/notifications?limit=100'; do TOKEN=$1 call GET "$r"; done | grep -c "Secret\|$NKEY" || true; }
expect "nor hear of it in rules, dashboards, saved queries or notifications" "$(hears "$DEV_TOKEN")" 0
expect "its owner sees all of that" "$([ "$(hears "$TOKEN")" -gt 0 ] && echo yes)" yes
ROLE=$(call GET /v1/projects/$NKEY/access | jq -r '.roles[] | select(.name == "Viewer") | .id')
call PUT "/v1/projects/$NKEY/access/members/$DEV" "{\"roleId\":\"$ROLE\"}" >/dev/null
expect "a role lets them in, only as far as it goes" "$(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC) $(TOKEN=$DEV_TOKEN status PATCH /v1/items/$SEC '{"title":"x"}')" "200 403"
call POST /v1/projects/$NKEY/cases '{"title":"Home","steps":[{"action":"Go to \"/\"","expected":"See \"Home\""}]}' >/dev/null
call POST /v1/projects/$NKEY/browser-runs "{\"baseUrl\":\"https://example.com\",\"caseRefs\":[\"$NKEY-TC-1\"]}" >/dev/null
expect "who can't execute tests can't take a browser runner's job" "$(TOKEN=$DEV_TOKEN call POST /v1/runner/claim '{}' | jq -r .job)" null
expect "who can, can" "$(call POST /v1/runner/claim '{}' | jq -r .job.caseRef)" "$NKEY-TC-1"
call DELETE "/v1/projects/$NKEY/access/members/$DEV" >/dev/null
expect "and taking it away shuts them out" "$(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC) $(hears "$DEV_TOKEN")" "404 0"
# Access: groups, end dates, blocking, and one answer to "why can they get in?".
acl() { call GET "/v1/projects/$NKEY/access/check?userId=$1" | jq -r '"\(.canOpen) \(.via)"'; }
put_acl() { call PUT "/v1/projects/$NKEY/access/$1" "$2" >/dev/null; }
RIA=$(call POST /v1/members "{\"email\":\"ria$n@example.com\",\"name\":\"Ria\",\"role\":\"admin\"}")
RIA_ID=$(echo "$RIA" | jq -r .id)
RIA_TOKEN=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$(echo "$RIA" | jq -r .inviteToken)\",\"password\":\"rias long password\"}" | jq -r .token)
expect "a workspace admin needs a role in the project too" "$(TOKEN=$RIA_TOKEN status GET /v1/items/$SEC) $(TOKEN=$RIA_TOKEN status PUT /v1/projects/$NKEY/access '{"access":"open"}') $(acl "$RIA_ID")" "404 404 false none"
expect "and can't hear of it in rules, dashboards, queries or the audit log" "$(hears "$RIA_TOKEN") $(TOKEN=$RIA_TOKEN call GET '/v1/audit?limit=1000' | grep -c "$NKEY" || true)" "0 0"
expect "nor get in by resetting the owner's password" "$(TOKEN=$RIA_TOKEN status POST "/v1/members/$(uid qa$n@example.com)/link")" 403
GRP=$(call POST /v1/groups "{\"name\":\"Contractors $n\"}" | jq -r --arg g "Contractors $n" '.[] | select(.name == $g) | .id')
call PUT "/v1/groups/$GRP/members/$DEV" >/dev/null
put_acl "groups/$GRP" "{\"roleId\":\"$ROLE\"}"
expect "a group lets its people in" "$(acl "$DEV") $(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC)" "true group 200"
expect "an admin can't join a group to reach a project they don't run" "$(TOKEN=$RIA_TOKEN status PUT "/v1/groups/$GRP/members/$RIA_ID") $(TOKEN=$RIA_TOKEN status DELETE "/v1/groups/$GRP")" "403 403"
expect "nor through someone who can open it" "$(TOKEN=$RIA_TOKEN status POST "/v1/members/$DEV/link")" 403
put_acl "members/$DEV/block" '{}'
expect "a block wins over the group" "$(acl "$DEV") $(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC)" "false blocked 404"
put_acl "members/$DEV" "{\"roleId\":\"$ROLE\",\"expiresAt\":\"$(date -u -d '+3 seconds' +%Y-%m-%dT%H:%M:%SZ)\"}"
expect "access can have an end" "$(acl "$DEV")" "true person"
expect "but not one in the past" "$(status PUT "/v1/projects/$NKEY/access/members/$DEV" "{\"roleId\":\"$ROLE\",\"expiresAt\":\"2020-01-01T00:00:00Z\"}")" 400
sleep 4
expect "and then it ends, by itself" "$(acl "$DEV") $(TOKEN=$DEV_TOKEN status GET /v1/items/$SEC)" "false ended 404"
call DELETE "/v1/projects/$NKEY/access/members/$DEV" >/dev/null
call DELETE "/v1/groups/$GRP/members/$DEV" >/dev/null
expect "leaving the group shuts them out" "$(acl "$DEV")" "false none"
expect "you can ask about yourself, others only as an administrator" "$(TOKEN=$DEV_TOKEN status GET "/v1/projects/$KEY/access/check") $(TOKEN=$DEV_TOKEN status GET "/v1/projects/$KEY/access/check?userId=$RIA_ID")" "200 403"
expect "the overview lists only projects you administer" "$(TOKEN=$RIA_TOKEN call GET /v1/access | grep -c "$NKEY" || true) $(call GET /v1/access | jq -r --arg k "$NKEY" --arg d "$DEV" '.people[] | select(.id == $d) | .access[$k].via')" "0 none"
CPY=CPY$((n % 1000))
call POST /v1/projects "{\"key\":\"$CPY\",\"name\":\"Copy\"}" >/dev/null
put_acl "groups/$GRP" "{\"roleId\":\"$ROLE\"}"
expect "access copies from another project you administer" "$(call POST "/v1/projects/$CPY/access/copy" "{\"from\":\"$NKEY\"}" | jq -r '"\(.access) \(.groups | length)"') $(TOKEN=$RIA_TOKEN status POST "/v1/projects/$CPY/access/copy" "{\"from\":\"$NKEY\"}")" "private 1 404"
call DELETE "/v1/members/$RIA_ID" >/dev/null

OWNKEY=OWN$((n % 1000))
TOKEN=$DEV_TOKEN call POST /v1/projects "{\"key\":\"$OWNKEY\",\"name\":\"Dev's own\"}" >/dev/null
for k in $KEY $IKEY; do call PUT /v1/projects/$k/access '{"access":"private"}' >/dev/null; done
expect "commits from another project's repository stay out of theirs" "$(TOKEN=$DEV_TOKEN call GET "/v1/projects/$OWNKEY/unlinked-commits?all=true" | jq '.commits | length') $([ "$(call GET "/v1/projects/$KEY/unlinked-commits?all=true" | jq '.commits | length')" -gt 0 ] && echo listed)" "0 listed"
for k in $KEY $IKEY; do call PUT /v1/projects/$k/access '{"access":"open"}' >/dev/null; done

# --- the project plan: the PMBOK Guide's processes, registers, changes, budget, baseline and AI drafts ---
PLN=PLN$((n % 1000))
call POST /v1/projects "{\"key\":\"$PLN\",\"name\":\"Plan\"}" >/dev/null
call PUT "/v1/projects/$PLN/access" '{"access":"open"}' >/dev/null
plan() { call "$1" "/v1/projects/$PLN/plan$2" ${3:+"$3"}; }
plan_status() { status "$1" "/v1/projects/$PLN/plan$2" ${3:+"$3"}; }
PEPIC=$(call POST "/v1/projects/$PLN/items" '{"type":"epic","title":"Checkout"}' | jq -r .ref)
PSTORY=$(call POST "/v1/projects/$PLN/items" "{\"type\":\"story\",\"title\":\"Pay by card\",\"parentRef\":\"$PEPIC\",\"storyPoints\":3,\"criteria\":[\"Charged once\"]}" | jq -r .ref)
expect "the plan lists forty processes in seven domains" "$(plan GET "" | jq -r '"\(.processes | length) \(.domains | length)"')" "40 7"
RISK=$(plan POST /records "{\"kind\":\"risk\",\"title\":\"The bank is late\",\"ownerId\":\"$DEV\",\"details\":{\"probability\":4,\"impact\":5,\"strategy\":\"reduce\",\"response\":\"Ask early\"}}")
RISK_ID=$(echo "$RISK" | jq -r .id)
expect "a risk is numbered and scored" "$(echo "$RISK" | jq -r '"\(.label) \(.score) \(.level)"')" "R-1 20 high"
expect "a score outside 1 to 5 is refused" "$(plan_status PATCH "/records/$RISK_ID" '{"details":{"impact":9}}')" 400
expect "a risk's response becomes a linked task" "$(plan POST "/records/$RISK_ID/work" '{"title":"Ask the bank for test cards"}' | jq -r '"\(.items | length) \(.items[0].type)"')" "1 task"
expect "a viewer reads the plan but changes nothing" "$(TOKEN=$VIEWER_TOKEN plan_status GET "") $(TOKEN=$VIEWER_TOKEN plan_status POST /records '{"kind":"risk","title":"x"}')" "200 403"
plan POST /records '{"kind":"stakeholder","title":"Support team","details":{"engagement":"neutral","wanted":"supportive"}}' >/dev/null
expect "a viewer never sees stakeholders" "$(TOKEN=$VIEWER_TOKEN plan GET /records | jq '[.[] | select(.kind == "stakeholder")] | length') $(plan GET /records | jq '[.[] | select(.kind == "stakeholder")] | length')" "0 1"
CR_ID=$(plan POST /records '{"kind":"change","title":"Add gift cards","details":{"reason":"Marketing asked","scheduleDays":5,"costImpact":2000}}' | jq -r .id)
expect "the cost of a change is hidden without Manage the project plan, and says so" "$(TOKEN=$DEV_TOKEN plan GET '/records?kind=change' | jq -r '.[0] | "\(.costHidden) \(.details.costImpact)"')" "true null"
expect "only someone who manages the plan decides a change" "$(TOKEN=$DEV_TOKEN plan_status POST "/records/$CR_ID/decision" '{"approve":true,"note":"ok"}') $(plan_status PATCH "/records/$CR_ID" '{"status":"approved"}') $(plan POST "/records/$CR_ID/decision" '{"approve":true,"note":"Worth it"}' | jq -r .status)" "403 400 approved"
expect "an approved change is not edited or deleted" "$(plan_status PATCH "/records/$CR_ID" '{"title":"More"}') $(plan_status DELETE "/records/$CR_ID")" "409 409"
expect "a developer can't open the budget" "$(TOKEN=$DEV_TOKEN plan_status GET /budget)" 403
plan PUT /budget '{"currency":"USD","hourlyRate":50}' >/dev/null
plan POST /costs '{"kind":"planned","category":"people","title":"Team","amount":10000}' >/dev/null
expect "the budget adds approved changes to planned costs" "$(plan POST /costs '{"kind":"actual","category":"software","title":"Test phones","amount":900}' | jq -r '"\(.budget) \(.actual)"')" "12000 900"
plan POST /baselines '{"note":"Agreed"}' >/dev/null
call POST "/v1/projects/$PLN/items" "{\"type\":\"story\",\"title\":\"Pay by phone\",\"parentRef\":\"$PEPIC\"}" >/dev/null
expect "a baseline shows the work added since" "$(plan GET "" | jq -r '.baseline | "\(.number) \(.since.added.count)"')" "1 1"
expect "a process is left out only with a reason" "$(plan_status PUT /processes/sourcing '{"choice":"not_needed"}') $(plan PUT /processes/sourcing '{"choice":"not_needed","reason":"We buy nothing"}' | jq -r '.processes[] | select(.id == "sourcing") | .state')" "400 not_needed"
expect "a plan page is written from the project" "$(plan POST /pages '{"kind":"charter"}' | jq -r .ref)" "$PLN-DOC-1"
call PUT /v1/ai/settings '{"apiKey":"sk-ant-smoke-test-key-000001"}' >/dev/null
DRAFTS=$(plan POST /drafts '{"areas":["work","docs","tests"]}')
expect "AI drafts work, pages and tests, and nothing is real yet" "$(echo "$DRAFTS" | jq -r '[.drafts[].area] | unique | join(" ")') $(call GET "/v1/projects/$PLN/cases" | jq length)" "docs tests work 0"
expect "a test with no expected result is dropped" "$(echo "$DRAFTS" | jq '[.drafts[] | select(.kind == "case")] | length')" 2
for k in record item page case; do
  D_ID=$(echo "$DRAFTS" | jq -r --arg k "$k" '[.drafts[] | select(.kind == $k)][0].id')
  MADE="${MADE:-} $(plan POST "/drafts/$D_ID/accept" '{}' | jq -r .result | sed -E "s/^$PLN-//; s/[0-9]+$//; s/-$//")"
done
expect "a person's yes makes the entry, the ticket, the page and the test" "$MADE" " R  DOC TC"
expect "the plan's AI drafts are measured too" "$(call GET "/v1/projects/$PLN/ai-usage" | jq -r '[.features[] | select(.feature | startswith("plan_"))] | "\(length) \([.[].decisions.unchanged] | add)"')" "3 4"
expect "a draft is accepted once" "$(plan_status POST "/drafts/$D_ID/accept" '{}')" 409

# Shared steps: written once, changed in one place. Test data: a case repeats for every row.
RKEY=RPT$((n % 1000))
call POST /v1/projects "{\"key\":\"$RKEY\",\"name\":\"Repeat\",\"access\":\"open\"}" >/dev/null
SIGN_IN='{"title":"Sign in","steps":[{"action":"Open the sign-in page","expected":"It shows"},{"action":"Sign in as a shopper","expected":"The shop opens"}]}'
SHARED=$(call POST /v1/projects/$RKEY/shared-steps "$SIGN_IN" | jq -r .id)
expect "shared steps have one name each" "$(status POST /v1/projects/$RKEY/shared-steps "$SIGN_IN")" 409
expect "viewers can read shared steps, not write them" "$(TOKEN=$VIEWER_TOKEN status GET /v1/projects/$RKEY/shared-steps) $(TOKEN=$VIEWER_TOKEN status POST /v1/projects/$RKEY/shared-steps "$SIGN_IN")" "200 403"
USE="{\"action\":\"Sign in\",\"shared\":\"$SHARED\",\"part\":0}"
RC1=$(call POST /v1/projects/$RKEY/cases "{\"title\":\"Pay by card\",\"steps\":[$USE,{\"action\":\"Pay {total} with {card}\",\"expected\":\"{result} shows\"}],\"dataTable\":{\"columns\":[\"card\",\"total\",\"result\"],\"rows\":[[\"Visa\",\"10\",\"Paid\"],[\"Expired\",\"10\",\"Declined\"],[\"Amex\",\"900\",\"Paid\"]]}}" | jq -r .ref)
RC2=$(call POST /v1/projects/$RKEY/cases "{\"title\":\"See past orders\",\"steps\":[$USE,{\"action\":\"Open Orders\",\"expected\":\"The list shows\"}]}" | jq -r .ref)
expect "a case gets the shared steps written out" "$(call GET /v1/cases/$RC1 | jq -r '[.steps[].action] | join(" | ")')" "Open the sign-in page | Sign in as a shopper | Pay {total} with {card}"
expect "changing them changes every case that uses them" "$(call PUT /v1/projects/$RKEY/shared-steps/$SHARED '{"title":"Sign in","steps":[{"action":"Sign in with a passkey","expected":"The shop opens"}]}' | jq .updated.cases) $(call GET /v1/cases/$RC2 | jq -r '[.steps[].action] | join(" | ")')" "2 Sign in with a passkey | Open Orders"
RRUN=$(call POST /v1/projects/$RKEY/runs "{\"name\":\"Cards\",\"caseRefs\":[\"$RC1\",\"$RC2\"]}" | jq -r .ref)
row() { call POST "/v1/runs/$RRUN/results/$RC1/rows/$1" "$2" | jq -r ".results[] | select(.caseRef == \"$RC1\") | \"\(.status) \(.rows.done)/\(.rows.total)\""; }
expect "a test with rows waits for every row" "$(row 0 '{"status":"passed"}')" "untested 1/3"
expect "one failed row fails the test" "$(row 1 '{"status":"failed","message":"It was paid"}')" "failed 2/3"
row 1 '{"status":"passed"}' >/dev/null
expect "all rows passed passes it" "$(row 2 '{"status":"passed"}')" "passed 3/3"
expect "there is no fourth row" "$(status POST /v1/runs/$RRUN/results/$RC1/rows/3 '{"status":"passed"}')" 404
call PATCH /v1/cases/$RC1 '{"dataTable":null}' >/dev/null
expect "a run keeps the rows it started with" "$(call GET /v1/runs/$RRUN/tests/$RC1 | jq '.rows | length')" 3
expect "removing shared steps leaves them in the cases" "$(call DELETE /v1/projects/$RKEY/shared-steps/$SHARED | jq .cases) $(call GET /v1/cases/$RC2 | jq -r '"\(.steps[0].action) \(.steps[0].shared)"')" "2 Sign in with a passkey null"

# Undo a change from a ticket's history.
UREF=$(call POST /v1/projects/$RKEY/items '{"type":"task","title":"First name","priority":"low"}' | jq -r .ref)
call PATCH /v1/items/$UREF '{"title":"Second name","priority":"high"}' >/dev/null
CHANGE=$(call GET /v1/items/$UREF/activity | jq -r '[.history[] | select(.undoable)][0].id')
expect "viewers can't undo a change" "$(TOKEN=$VIEWER_TOKEN status POST /v1/items/$UREF/history/$CHANGE/undo)" 403
call POST /v1/items/$UREF/history/$CHANGE/undo >/dev/null
expect "undo sets back everything the change did" "$(call GET /v1/items/$UREF | jq -r '"\(.title) \(.priority)"')" "First name low"
expect "undo is only for this ticket's changes" "$(status POST /v1/items/$SREF/history/$CHANGE/undo)" 404

# Two-step sign-in: a code from an app after the password.
totp() { node --input-type=module -e "import { codeFor, stepAt } from '$here/../apps/api/dist/auth/mfa.js'; console.log(codeFor('$1', stepAt(Date.now()) + $2))"; }
MW=$(TOKEN= WS= call POST /v1/auth/signup "{\"email\":\"mfa$n@example.com\",\"name\":\"Mia\",\"password\":\"correct horse battery\",\"workspaceName\":\"Two step $n\"}")
MT=$(echo "$MW" | jq -r .token) MWS=$(echo "$MW" | jq -r .workspace.id)
mfa() { TOKEN=$MT WS= call "$@"; }
mfa_status() { TOKEN=$MT WS= status "$@"; }
mlogin() { TOKEN= WS= status POST /v1/auth/login "{\"email\":\"mfa$n@example.com\",\"password\":\"correct horse battery\",\"code\":\"$1\"}"; }
MIA2=$(TOKEN= WS= call POST /v1/auth/login "{\"email\":\"mfa$n@example.com\",\"password\":\"correct horse battery\"}" | jq -r .token)
expect "setting up a second step needs the password" "$(mfa_status POST /v1/auth/mfa/start '{"password":"wrong"}')" 400
SECRET=$(mfa POST /v1/auth/mfa/start '{"password":"correct horse battery"}' | jq -r .secret)
expect "an unfinished setup doesn't change sign-in" "$(mlogin "")" 200
expect "an owner without a second step can't require it" "$(TOKEN=$MT WS=$MWS status PUT /v1/workspace/mfa '{"required":true}')" 403
C1=$(totp "$SECRET" 0)
CODES=$(mfa POST /v1/auth/mfa/confirm "{\"code\":\"$C1\"}" | jq -r '.recoveryCodes[]')
expect "the first right code turns it on, with ten recovery codes" "$(echo "$CODES" | wc -l | tr -d ' ') $(mfa GET /v1/auth/mfa | jq .on)" "10 true"
expect "it ends other sessions, not this one" "$(TOKEN=$MIA2 WS= status GET /v1/me) $(mfa_status GET /v1/me)" "401 200"
expect "the password alone no longer signs in" "$(mlogin "") $(mlogin "$C1")" "401 401"
C2=$(totp "$SECRET" 1)
expect "a code signs in once" "$(mlogin "$C2") $(mlogin "$C2")" "200 401"
R1=$(echo "$CODES" | sed -n 1p) R2=$(echo "$CODES" | sed -n 2p)
expect "a recovery code signs in once" "$(mlogin "$R1") $(mlogin "$R1")" "200 401"
TOKEN=$MT WS=$MWS call PUT /v1/workspace/mfa '{"required":true}' >/dev/null
BOB=$(TOKEN=$MT WS=$MWS call POST /v1/members "{\"email\":\"bob$n@example.com\",\"name\":\"Bob\"}")
BT=$(TOKEN= WS= call POST /v1/auth/accept-invite "{\"token\":\"$(echo "$BOB" | jq -r .inviteToken)\",\"password\":\"bobs long password\"}" | jq -r .token)
expect "a workspace that requires it stays shut without it" "$(TOKEN=$BT WS=$MWS status GET /v1/projects) $(TOKEN=$BT WS= call GET /v1/me | jq -r '.workspaces[0].mfa_missing')" "403 true"
expect "and to CI uploads made with such a token" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$INGEST/v1/projects/NONE/junit" -H "authorization: Bearer $BT" -H "x-trace-workspace: $MWS" -d '<testsuites/>')" 403
BS=$(TOKEN=$BT WS= call POST /v1/auth/mfa/start '{"password":"bobs long password"}' | jq -r .secret)
TOKEN=$BT WS= call POST /v1/auth/mfa/confirm "{\"code\":\"$(totp "$BS" 0)\"}" >/dev/null
expect "it opens once they set it up" "$(TOKEN=$BT WS=$MWS status GET /v1/projects)" 200
BL=$(TOKEN=$MT WS=$MWS call POST "/v1/members/$(echo "$BOB" | jq -r .id)/link" | jq -r .token)
expect "a password link doesn't get around it" "$(TOKEN= WS= status POST /v1/auth/accept-invite "{\"token\":\"$BL\",\"password\":\"someone elses pass\"}")" 401
expect "an owner can turn it off for someone who lost their phone" "$(TOKEN=$MT WS=$MWS status DELETE "/v1/members/$(echo "$BOB" | jq -r .id)/mfa") $(TOKEN=$BT WS=$MWS status GET /v1/projects)" "200 403"
for _ in 1 2 3 4 5; do mlogin 000000 >/dev/null; done
expect "five wrong codes lock it, even for a right one" "$(mlogin "$R2")" 429

# Features an admin can turn off: the routes refuse, the data stays, the rest carries on.
expect "optional features start on" "$(call GET /v1/features | jq -r '[.[] | select(.on) | .id] | sort | join(" ")')" "ai-quality plan sprint-reports test-automation"
expect "only admins turn a feature off" "$(TOKEN=$DEV_TOKEN status PUT /v1/features/plan '{"on":false}')" 403
call PUT /v1/features/plan '{"on":false}' >/dev/null
expect "an off feature refuses, and the rest works" "$(plan_status GET "") $(status GET "/v1/projects/$PLN/items")" "403 200"
expect "it is still on in another workspace" "$(TOKEN=$RT WS=$RW call GET /v1/features | jq -r '.[] | select(.id == "plan") | .on')" true
call PUT /v1/features/plan '{"on":true}' >/dev/null
expect "its data is there when it is back" "$(plan GET "" | jq -r '.baseline.number')" 1
expect "a feature that is always on can't be turned off" "$(status PUT /v1/features/auth '{"on":false}')" 404

# Deleting a project: only an admin who is a person, and only with its key typed.
GONE_KEY=DEL$((n % 1000))
call POST /v1/projects "{\"key\":\"$GONE_KEY\",\"name\":\"To delete\",\"access\":\"open\"}" >/dev/null
GONE_REF=$(call POST /v1/projects/$GONE_KEY/items '{"type":"task","title":"Goes with its project"}' | jq -r .ref)
expect "members and agents can't delete a project" "$(TOKEN=$DEV_TOKEN status DELETE /v1/projects/$GONE_KEY "{\"confirm\":\"$GONE_KEY\"}") $(TOKEN=$AGENT_TOKEN WS= status DELETE /v1/projects/$GONE_KEY "{\"confirm\":\"$GONE_KEY\"}")" "403 403"
expect "nor an admin who types another key" "$(status DELETE /v1/projects/$GONE_KEY "{\"confirm\":\"$KEY\"}")" 400
expect "typing its key deletes it, its tickets too" "$(status DELETE /v1/projects/$GONE_KEY "{\"confirm\":\"$GONE_KEY\"}") $(status GET /v1/projects/$GONE_KEY) $(status GET /v1/items/$GONE_REF)" "200 404 404"
expect "and the audit log has it" "$(call GET '/v1/audit?action=project.deleted' | jq -r '[.. | objects | select(.action? == "project.deleted") | .target][0]')" "$GONE_KEY"
expect "no other project is touched" "$(status GET /v1/items/$SREF)" 200

if command -v mosquitto_sub >/dev/null; then
  sub() { timeout 3 mosquitto_sub -h "$MQTT_HOST" -u x -P "$1" -t "$2" -C 1 -W 2 2>&1 || true; }
  expect "broker refuses a bad token" "$(sub nope "trace/$WS/$KEY/events" | grep -ci 'not authorised\|refused')" 1
  expect "broker refuses wildcards" "$(sub "$DEV_TOKEN" 'trace/#' | grep -c 'denied\|Subscription failed\|not authorised' || true)" 1
  # The dev's own notifications: the story was assigned to them, so reassigning it sends one.
  (timeout 5 mosquitto_sub -h "$MQTT_HOST" -u dev -P "$DEV_TOKEN" -t "trace/$WS/users/$DEV/notifications" -C 1 > /tmp/smoke-notif.txt 2>&1 &)
  sleep 1
  call PATCH /v1/items/$SREF '{"status":"in_progress"}' >/dev/null
  sleep 2
  expect "assignee gets a live notification naming the statuses" "$(grep -c "changed status (Backlog to In progress)" /tmp/smoke-notif.txt)" 1
  # Signing out cuts a connection that is open already. The broker looks every MQTT_RECHECK_EVERY, 1s in CI.
  if [ "${MQTT_RECHECK_EVERY:-}" = 1s ]; then
    GONE=$(TOKEN= WS= call POST /v1/auth/login "{\"email\":\"dev$n@example.com\",\"password\":\"another long password\"}" | jq -r .token)
    (timeout 8 mosquitto_sub -h "$MQTT_HOST" -u x -P "$GONE" -t "trace/$WS/$KEY/events" > /tmp/smoke-gone.txt 2>&1 &)
    (timeout 8 mosquitto_sub -h "$MQTT_HOST" -u x -P "$DEV_TOKEN" -t "trace/$WS/$KEY/events" > /tmp/smoke-stays.txt 2>&1 &)
    sleep 1
    call PATCH /v1/items/$SREF '{"title":"Heard by both"}' >/dev/null
    sleep 1
    TOKEN=$GONE WS= call POST /v1/auth/logout >/dev/null
    sleep 3
    call PATCH /v1/items/$SREF '{"title":"Heard by one"}' >/dev/null
    sleep 1
    expect "signing out ends live updates, for that session only" "$(grep -c '^{' /tmp/smoke-gone.txt) $(grep -c '^{' /tmp/smoke-stays.txt)" "1 2"
  fi
fi
echo "all checks passed (workspace $WS)"
