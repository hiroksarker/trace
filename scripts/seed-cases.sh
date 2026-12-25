#!/usr/bin/env bash
# Turns on test case review in the demo SHOP project (after seed-demo.sh and seed-access.sh) and writes
# a few cases TestRail and Zephyr style, in each review status: Priya (QA) approves the owner's cases
# and sends one back, and her own case waits for someone else to review it.
# Usage: EMAIL=... PASSWORD=... scripts/seed-cases.sh
set -euo pipefail
API=${API:-http://localhost:3000}
EMAIL=${EMAIL:?the demo owner\'s email}
PASSWORD=${PASSWORD:?the demo owner password that seed-demo.sh printed}
TEAM_PASSWORD=${TEAM_PASSWORD:-$(openssl rand -base64 18)}
TOKEN="" WS=""
call() {
  curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' \
    ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}
}
login() { TOKEN= call POST /v1/auth/login "{\"email\":\"$1\",\"password\":\"$2\"}" | jq -r .token; }
OWNER=$(login "$EMAIL" "$PASSWORD")
PRIYA=$(login priya@example.com "$TEAM_PASSWORD")
TOKEN=$OWNER
WS=${WS_ID:-$(call GET /v1/me | jq -r '.workspaces[0].id')}
as() { local t=$1; shift; TOKEN=$t call "$@"; }
ref() { jq -r .ref; }

call PUT /v1/projects/SHOP/case-rules '{"enforced":true,"everyStepExpected":true,"requireReference":true,"requireReview":true,"separateReviewer":true,"approvedOnlyInRuns":true}' >/dev/null

# Approved: written by the owner, approved by Priya.
A=$(call POST /v1/projects/SHOP/cases '{
  "title":"Pay with a saved card that needs 3-D Secure","feature":"Checkout > Payments","type":"functional","priority":"critical","estimate":"10m",
  "objective":"A saved card that asks for 3-D Secure is charged once, after the shopper approves it.",
  "preconditions":"A signed-in shopper with a saved Visa that requires 3-D Secure, and one item in the cart.",
  "steps":[
    {"action":"Open the cart and choose Checkout","expected":"The payment step lists the saved Visa ending 3184"},
    {"action":"Pick the saved Visa and choose Pay","data":"Card: 4000 0027 6000 3184","expected":"The bank’s 3-D Secure window opens"},
    {"action":"Approve the payment in the 3-D Secure window","expected":"The order confirmation shows the order number and $42.00 charged"},
    {"action":"Open Orders","expected":"The new order is listed as Paid, with one $42.00 charge"}],
  "itemRefs":["SHOP-2"]}' | ref)
call POST /v1/cases/$A/submit >/dev/null
as "$PRIYA" POST /v1/cases/$A/approve '{}' >/dev/null

# Approved, text template.
B=$(call POST /v1/projects/SHOP/cases '{
  "title":"Refund a paid order in full","feature":"Checkout > Refunds","template":"text","type":"regression","priority":"high","estimate":"15m",
  "preconditions":"A paid order for $42.00 and a support agent signed in.",
  "stepsText":"1. Open the order in the support console.\n2. Choose Refund, pick Full refund and confirm.\n3. Open the shopper’s order history.",
  "expectedText":"The order shows Refunded, the card is credited $42.00 once, and the shopper gets a refund email.",
  "itemRefs":["SHOP-3"]}' | ref)
call POST /v1/cases/$B/submit >/dev/null
as "$PRIYA" POST /v1/cases/$B/approve '{}' >/dev/null

# Sent back to draft with a note.
C=$(call POST /v1/projects/SHOP/cases '{
  "title":"Apply an expired coupon","feature":"Checkout > Coupons","type":"functional","priority":"medium","estimate":"5m",
  "steps":[{"action":"Add any item to the cart","expected":"The cart shows one item"},{"action":"Apply the coupon","data":"SUMMER23 (expired 31 Aug)","expected":"The cart says “This coupon has expired”"}],
  "itemRefs":["SHOP-3"]}' | ref)
call POST /v1/cases/$C/submit >/dev/null
as "$PRIYA" POST /v1/cases/$C/reject '{"note":"Say what the error says, and check the total didn’t change."}' >/dev/null

# Waiting for review: Priya wrote it, so someone else has to approve it.
D=$(as "$PRIYA" POST /v1/projects/SHOP/cases '{
  "title":"Card declined for insufficient funds","feature":"Checkout > Payments","type":"functional","priority":"high","estimate":"5m",
  "preconditions":"A signed-in shopper with one item in the cart.",
  "steps":[
    {"action":"Choose Checkout and pay with a new card","data":"Card: 4000 0000 0000 9995","expected":"The payment step shows “Your card has insufficient funds.”"},
    {"action":"Open Orders","expected":"No new order is listed and nothing is charged"}],
  "itemRefs":["SHOP-2"]}' | ref)
as "$PRIYA" POST /v1/cases/$D/submit >/dev/null

# Still a draft.
E=$(call POST /v1/projects/SHOP/cases '{
  "title":"Pay with Apple Pay on Safari","feature":"Checkout > Payments","type":"compatibility","priority":"medium",
  "steps":[{"action":"Open the cart in Safari on an iPhone and choose Apple Pay","expected":"The Apple Pay sheet shows $42.00"}],
  "itemRefs":["SHOP-2"]}' | ref)

# Deprecated: an old case nobody runs any more.
F=$(call POST /v1/projects/SHOP/cases '{
  "title":"Pay by PayPal (removed in 2.0)","feature":"Checkout > Payments","type":"functional","priority":"low",
  "steps":[{"action":"Choose PayPal at checkout","expected":"PayPal opens"}],"itemRefs":["SHOP-2"]}' | ref)
call POST /v1/cases/$F/deprecate >/dev/null

echo "Case review on in SHOP: $A and $B approved, $C sent back, $D in review, $E draft, $F deprecated."
