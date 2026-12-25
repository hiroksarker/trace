#!/usr/bin/env bash
# Sets up a project with a workflow whose statuses say who owns the next step, as in the
# Acme "Workflow Improvement" proposal: the ladder from Backlog to Done, Fix Required as a
# loop, side statuses (Blocked, Input Needed, On Hold, Abandoned), an Internal bypass of UAT,
# Dev / Review / QA / Bug subtasks with their own paths, Initiative above Epic, a Definition of
# Ready and of Done, QA Task Type and Write-up fields, a WIP limit of 2 per person, UAT Complete
# counted as sprint-complete, and an ad hoc kanban board. Safe to run on a new or empty project.
# Usage: EMAIL=... PASSWORD=... KEY=PE [NEW=1] scripts/seed-ownership-workflow.sh
#   NEW=1 signs up a new account (EMAIL) and workspace first.
set -euo pipefail
API=${API:-http://localhost:3000}
KEY=${KEY:-PE}
EMAIL=${EMAIL:?the account email}
PASSWORD=${PASSWORD:?the demo owner password that seed-demo.sh printed}
TOKEN="" WS=""
call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}
if [ "${NEW:-}" = 1 ]; then
  call POST /v1/auth/signup "{\"email\":\"$EMAIL\",\"name\":\"Nadia EM\",\"password\":\"$PASSWORD\",\"workspaceName\":\"Acme\"}" >/dev/null
fi
TOKEN=$(call POST /v1/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" | jq -r .token)
WS=${WS_ID:-$(call GET /v1/me | jq -r '.workspaces[0].id')}
call GET "/v1/projects/$KEY/workflow" >/dev/null 2>&1 || call POST /v1/projects "{\"key\":\"$KEY\",\"name\":\"Product Engineering\",\"access\":\"open\"}" >/dev/null

# Issue types: Initiative above epics, and the five subtask types.
call PUT "/v1/projects/$KEY/issue-types" "$(call GET "/v1/projects/$KEY/issue-types" | jq '{types: (
  [.[] | select(.subtask | not) | {id, name, base, subtask, top}] + [
    {name: "Initiative", base: "epic", top: true},
    {name: "Dev Subtask", base: "task", subtask: true},
    {name: "Review Subtask", base: "task", subtask: true},
    {name: "QA Subtask", base: "task", subtask: true},
    {name: "Bug-subtask", base: "bug", subtask: true}
  ] + [.[] | select(.subtask) | {id, name, base, subtask}]
)}')" >/dev/null
TYPES=$(call GET "/v1/projects/$KEY/issue-types")
tid() { echo "$TYPES" | jq -r ".[] | select(.name == \"$1\") | .id"; }
STORY=$(tid Story) BUG=$(tid Bug) TASK=$(tid Task) DEV=$(tid "Dev Subtask") REV=$(tid "Review Subtask")
QAS=$(tid "QA Subtask") BSUB=$(tid "Bug-subtask") SUB=$(tid Subtask)
PARENTS="[\"$STORY\",\"$BUG\",\"$TASK\"]"

# Statuses, in board order. Parent-only rungs are kept for stories, bugs and tasks; Resolved is the Bug-subtask's.
call PUT "/v1/projects/$KEY/workflow" "$(jq -n --argjson p "$PARENTS" --arg dev "$DEV" --arg bsub "$BSUB" '{states: [
  {name: "Backlog", stage: "backlog", itemTypes: $p},
  {name: "To Do", stage: "todo"},
  {name: "In Progress", stage: "in_progress"},
  {name: "Fix Required", stage: "in_progress", itemTypes: ($p + [$dev, $bsub])},
  {name: "Ready for Dev Review", stage: "in_review", itemTypes: $p},
  {name: "Dev Review in Progress", stage: "in_review", itemTypes: $p},
  {name: "Dev Complete", stage: "in_review", itemTypes: $p},
  {name: "Ready for QA", stage: "in_review", itemTypes: $p},
  {name: "QA In Progress", stage: "in_review", itemTypes: $p},
  {name: "Resolved", stage: "in_review", itemTypes: [$bsub]},
  {name: "Ready for EM", stage: "in_review", itemTypes: $p},
  {name: "Ready for UAT", stage: "in_review", itemTypes: $p},
  {name: "UAT In Progress", stage: "in_review", itemTypes: $p},
  {name: "UAT Complete", stage: "in_review", itemTypes: $p},
  {name: "Ready for Deployment", stage: "in_review", itemTypes: $p},
  {name: "Done", stage: "done"},
  {name: "Blocked", stage: "in_progress", side: true},
  {name: "Input Needed", stage: "in_progress", side: true},
  {name: "On Hold", stage: "todo", side: true},
  {name: "Abandoned", stage: "done", side: true}
], moves: {}}')" >/dev/null

# Fields, checklists and project settings.
call PUT "/v1/projects/$KEY/fields" "$(jq -n --arg qa "$QAS" --argjson p "$PARENTS" '{fields: [
  {name: "QA Task Type", kind: "select", itemTypes: [$qa], options: ["Test Execution", "Accessibility", "Automation Execution", "Compatibility", "Performance", "Network", "Regression", "Security", "Smoke"]},
  {name: "Write-up", kind: "url", itemTypes: $p},
  {name: "Root cause", kind: "text", itemTypes: [($p[1])]}
]}')" >/dev/null
call PUT "/v1/projects/$KEY/checklists" "$(jq -n --arg story "$STORY" --argjson p "$PARENTS" '{checklists: [
  {name: "Definition of Ready", itemTypes: [$story], items: [
    "Designs are complete, approved and linked",
    "Problem statement, scope and out-of-scope are in the description",
    "Specs, API contracts and data models are linked",
    "Spec review with Engineering is done",
    "Behaviour changes are approved by the Director of Engineering",
    "Impact analysis is done",
    "Acceptance criteria are defined and testable",
    "Dependencies have \"is blocked by\" links",
    "Sized and reviewed for sprint fit",
    "QA considerations are captured"]},
  {name: "Definition of Done", itemTypes: $p, items: [
    "Acceptance criteria verified",
    "Deployed to production and verified",
    "Write-up published and linked (root cause for bugs)"]}
]}')" >/dev/null

FLOW=$(call GET "/v1/projects/$KEY/workflow/transitions")
sid() { echo "$FLOW" | jq -r ".states[] | select(.name == \"$1\") | .id"; }
cid() { echo "$FLOW" | jq -r ".checklists[] | select(.name == \"$1\") | .id"; }
fid() { echo "$FLOW" | jq -r ".fields[] | select(.name == \"$1\") | .id"; }
role() { call GET "/v1/projects/$KEY/access" | jq -r ".roles[] | select(.name == \"$1\") | .id"; }
QA=$(role QA) ADM=$(role Administrator)
call PUT "/v1/projects/$KEY/work-settings" "{\"personWipLimit\":2,\"sprintDoneStates\":[\"UAT Complete\",\"Ready for Deployment\"],\"resolutions\":[\"Done\",\"Duplicate\",\"Won't Fix\",\"Obsolete\"]}" >/dev/null

# Transitions: the ladder for parents, short paths for subtasks, the Fix Required loop and the Internal bypass.
jq -n \
  --arg bl "$(sid Backlog)" --arg td "$(sid 'To Do')" --arg ip "$(sid 'In Progress')" --arg fr "$(sid 'Fix Required')" \
  --arg rdr "$(sid 'Ready for Dev Review')" --arg dri "$(sid 'Dev Review in Progress')" --arg dc "$(sid 'Dev Complete')" \
  --arg rqa "$(sid 'Ready for QA')" --arg qip "$(sid 'QA In Progress')" --arg res "$(sid Resolved)" --arg rem "$(sid 'Ready for EM')" \
  --arg ruat "$(sid 'Ready for UAT')" --arg uip "$(sid 'UAT In Progress')" --arg uc "$(sid 'UAT Complete')" \
  --arg rfd "$(sid 'Ready for Deployment')" --arg dn "$(sid Done)" --arg blk "$(sid Blocked)" --arg inn "$(sid 'Input Needed')" \
  --arg hold "$(sid 'On Hold')" --arg ab "$(sid Abandoned)" \
  --argjson p "$PARENTS" --arg dev "$DEV" --arg rev "$REV" --arg qas "$QAS" --arg bsub "$BSUB" --arg sub "$SUB" \
  --arg qa "$QA" --arg adm "$ADM" --arg dod "$(cid 'Definition of Done')" --arg dor "$(cid 'Definition of Ready')" \
  --arg wu "$(fid 'Write-up')" '
  ([$dev, $rev, $qas, $sub]) as $subs |
  {
    enforced: true,
    transitions: [
      {from:$bl,to:$td},{from:$td,to:$bl},{from:$td,to:$ip},
      {from:$ip,to:$rdr,itemTypes:$p},{from:$rdr,to:$dri},{from:$dri,to:$dc},{from:$dri,to:$fr},
      {from:$dc,to:$rqa},{from:$rqa,to:$qip},{from:$qip,to:$rem},{from:$qip,to:$fr},
      {from:$rem,to:$ruat},{from:$rem,to:$rfd,labels:["Internal"]},
      {from:$ruat,to:$uip},{from:$uip,to:$uc},{from:$uip,to:$fr},{from:$uc,to:$rfd},{from:$rfd,to:$dn},
      {from:$fr,to:$ip},
      {from:$ip,to:$dn,itemTypes:$subs},{from:$dn,to:$fr,itemTypes:[$dev]},{from:$ip,to:$fr,itemTypes:[$dev]},
      {from:$ip,to:$res,itemTypes:[$bsub]},{from:$res,to:$dn,itemTypes:[$bsub],roles:[$qa,$adm]},{from:$res,to:$fr,itemTypes:[$bsub]}
    ],
    rules: {
      ($td): {roles: [], checks: ["checklist_done"], options: {checklists: [$dor]}},
      ($rfd): {roles: [], checks: ["subtasks_done", "no_open_bugs"], options: {skipTitles: ["[PROD]"]}},
      ($dn): {roles: [], checks: ["subtasks_done", "checklist_done", "fields_set"], options: {checklists: [$dod], fields: [$wu]}},
      ($fr): {roles: [], checks: ["note_given"]},
      ($blk): {roles: [], checks: ["note_given", "link_present"], options: {links: ["is blocked by"]}},
      ($inn): {roles: [], checks: ["note_given"]},
      ($hold): {roles: [], checks: ["note_given"]},
      ($ab): {roles: [], checks: ["fields_set"], options: {fields: ["resolution"]}}
    }
  }' > /tmp/trace-transitions.json
call PUT "/v1/projects/$KEY/workflow/transitions" "$(cat /tmp/trace-transitions.json)" >/dev/null

# Boards: the team board with WIP limits on the work columns, and an ad hoc kanban board.
BOARD=$(call GET "/v1/projects/$KEY/boards" | jq -r '.[0].id')
call PATCH "/v1/projects/$KEY/boards/$BOARD" '{"columns":[
  {"name":"To Do","states":["To Do"]},
  {"name":"In Progress","states":["In Progress","Fix Required"],"wip":4},
  {"name":"Dev Review","states":["Ready for Dev Review","Dev Review in Progress","Dev Complete"]},
  {"name":"QA","states":["Ready for QA","QA In Progress","Resolved"],"wip":4},
  {"name":"EM / UAT","states":["Ready for EM","Ready for UAT","UAT In Progress","UAT Complete"]},
  {"name":"Release","states":["Ready for Deployment"]},
  {"name":"Done","states":["Done"]},
  {"name":"Side","states":["Blocked","Input Needed","On Hold"]}
]}' >/dev/null
call POST "/v1/projects/$KEY/boards" '{"name":"Ad hoc (CS, PT, QRT)","mode":"kanban","query":"labels in (CS, PT, QRT)"}' >/dev/null 2>&1 || true
echo "Ownership workflow set up in $KEY."
