#!/bin/sh
# Installs Trace on any computer that has Docker: gets the code, makes this install's own
# passwords and keys, builds and starts everything, and creates your account.
#
#   ./install.sh                  from a copy of the code (cloned or unzipped)
#   sh install.sh                 on its own: downloads the code into ./trace first
#
# Safe to run again: it keeps your settings and data, and updates to the code in this folder. It
# backs up the database before changing it, and puts the old version back if the new one fails.
# Works in sh on Linux, macOS and Windows (WSL or Git Bash). Run with --help for the options.
set -eu

REPO=${TRACE_REPO:-hiroksarker/trace}
REF=${TRACE_REF:-main}

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
die() { printf '\nCould not install Trace: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Install Trace with Docker.

  ./install.sh [options]

  --email EMAIL        your sign-in email       (asked for when left out)
  --name NAME          your name
  --workspace NAME     your team's name         (default: My team)
  --port PORT          port to open Trace on    (default: the first free one from 8080)
  --lan                let other computers on your network open Trace (default: this computer only)
  --public-url URL     the address people open Trace at, when it is behind your own domain
  --dir DIR            where to put the code when it has to be downloaded (default: ./trace)
  --no-backup          don't copy the database before an update changes it
  --build              build Trace here, also when this version can be downloaded ready-made
  --yes                ask nothing; use the options and defaults, and make a password
  --reset-password EMAIL
                       give someone who can't sign in a new password, then stop
  --help               show this

To choose the password without being asked, set TRACE_ADMIN_PASSWORD (10 to 200 characters).
To install from your own private copy, set TRACE_REPO=you/trace and sign in with gh, or put a
token in GH_TOKEN.
EOF
}

# --- Small helpers -----------------------------------------------------------

random_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

setting() { sed -n "s/^$1=//p" "${2:-.env}" | tail -n 1 | tr -d '\r'; }

# True when .env already holds a value of the person's own, not the one from .env.example.
chosen() { [ -n "$(setting "$1")" ] && [ "$(setting "$1")" != "$(setting "$1" .env.example)" ]; }

# Replaces KEY's line in .env, or adds it. The value goes through the environment, so any
# character is safe, and .env stays readable by its owner only.
set_setting() {
  KEY=$1 VALUE=$2 awk '
    index($0, ENVIRON["KEY"] "=") == 1 { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }' .env > .env.new
  mv .env.new .env
}

ask() { # ask "Question" "default" -> $REPLY
  if [ -n "$2" ]; then printf '%s [%s]: ' "$1" "$2" > /dev/tty; else printf '%s: ' "$1" > /dev/tty; fi
  IFS= read -r REPLY < /dev/tty || die "no answer"
  [ -n "$REPLY" ] || REPLY=$2
}

ask_secret() { # ask_secret "Question" -> $REPLY, without showing it
  printf '%s: ' "$1" > /dev/tty
  old_tty=$(stty -g < /dev/tty)
  trap 'stty "$old_tty" < /dev/tty; exit 130' INT TERM
  stty -echo < /dev/tty
  IFS= read -r REPLY < /dev/tty || REPLY=""
  stty "$old_tty" < /dev/tty
  trap - INT TERM
  printf '\n' > /dev/tty
}

valid_email() { printf '%s' "$1" | grep -Eq '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:].]{2,}$'; }

valid_password() {
  # Counted in bytes, which is never less than the characters the API counts.
  length=$(($(printf '%s' "$1" | wc -c)))
  [ "$length" -ge 10 ] && [ "$length" -le 200 ]
}

# --- Steps ---------------------------------------------------------------------

check_docker() {
  command -v docker >/dev/null 2>&1 ||
    die "Docker isn't installed. Get it from https://docs.docker.com/get-docker/ and run this again."
  docker compose version >/dev/null 2>&1 ||
    die "Docker Compose v2 is missing. Update Docker, or see https://docs.docker.com/compose/install/"
  if ! problem=$(docker info 2>&1 >/dev/null); then
    case $problem in
      *"permission denied"*) die "your user may not use Docker. On Linux: sudo usermod -aG docker \$USER, sign out and in, then run this again." ;;
      *) die "Docker isn't running. Start Docker (on a Mac or Windows PC, open Docker Desktop), wait until it's ready, then run this again." ;;
    esac
  fi
}

# Works in the folder this script is in when that is a copy of the code; otherwise downloads one.
find_code() {
  here=""
  case $0 in */install.sh | install.sh) here=$(cd "$(dirname "$0")" && pwd -P) ;; esac
  if [ -n "$here" ] && [ -f "$here/docker-compose.yml" ] && [ -f "$here/.env.example" ] && [ -z "$DIR" ]; then
    cd "$here"
    return
  fi
  DIR=${DIR:-trace}
  if [ -f "$DIR/docker-compose.yml" ] && [ -f "$DIR/.env.example" ]; then
    say "Using the code already in $DIR."
  elif [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
    die "the folder $DIR already has something else in it. Pick another with --dir."
  else
    step "Downloading Trace into $DIR"
    download
  fi
  cd "$DIR"
}

download() {
  # With a token: the archive, sent to curl on stdin so the token shows up in no process list.
  token=${GH_TOKEN:-${GITHUB_TOKEN:-}}
  if [ -n "$token" ] && command -v curl >/dev/null 2>&1; then
    archive=$(mktemp)
    if printf 'header = "Authorization: Bearer %s"\n' "$token" |
      curl -fsSL -K - -o "$archive" "https://api.github.com/repos/$REPO/tarball/$REF"; then
      unpack "$archive"
      return
    fi
    rm -f "$archive"
  fi
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1 && command -v git >/dev/null 2>&1; then
    gh repo clone "$REPO" "$DIR" -- --quiet --depth 1 --branch "$REF" && return
  fi
  if command -v git >/dev/null 2>&1; then
    git clone --quiet --depth 1 --branch "$REF" "https://github.com/$REPO.git" "$DIR" && return
  elif command -v curl >/dev/null 2>&1; then
    archive=$(mktemp)
    curl -fsSL -o "$archive" "https://github.com/$REPO/archive/$REF.tar.gz" && { unpack "$archive"; return; }
    rm -f "$archive"
  fi
  die "the code could not be downloaded from github.com/$REPO. Check the internet connection and run this again. For a private copy, sign in with 'gh auth login' or set GH_TOKEN first. Or unzip a copy of the code and run install.sh inside it."
}

unpack() {
  mkdir -p "$DIR"
  tar -xzf "$1" -C "$DIR" --strip-components 1
  rm -f "$1"
}

# Never touches another Trace: Compose names an install after its folder, so a second folder
# called "trace" would take over the first one's containers and database.
check_other_install() {
  PROJECT=$(docker compose config --no-interpolate 2>/dev/null | sed -n 's/^name: //p' | head -n 1)
  [ -n "$PROJECT" ] || die "Docker Compose can't read docker-compose.yml in $(pwd)."
  for other in $(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT"); do
    folder=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$other")
    [ -d "$folder" ] || continue
    [ "$(cd "$folder" && pwd -P)" = "$(pwd -P)" ] ||
      die "another install named \"$PROJECT\" runs from $folder. Nothing was changed. To update that one, run install.sh there. To add a second, use a folder with another name, such as --dir trace2."
  done
  HAS_DATA=no
  if docker volume inspect "${PROJECT}_pgdata" >/dev/null 2>&1; then HAS_DATA=yes; fi
  if [ "$HAS_DATA" = yes ] && [ ! -f .env ]; then
    die "there is already a Trace database (Docker volume ${PROJECT}_pgdata), but no .env file here with its password. Nothing was changed. Put that install's .env back in $(pwd), or use a folder with another name, such as --dir trace2."
  fi
}

choose_password() { # -> $PASSWORD, asked for or made
  if [ "$ASK" = yes ] && [ -z "$PASSWORD" ]; then
    while :; do
      ask_secret "Password, 10 characters or more (press Enter to have one made)"
      PASSWORD=$REPLY
      [ -n "$PASSWORD" ] || break
      if ! valid_password "$PASSWORD"; then say "Use 10 to 200 characters."; continue; fi
      ask_secret "The same password again"
      [ "$REPLY" = "$PASSWORD" ] && break
      say "They don't match."
    done
  fi
  MADE_PASSWORD=no
  if [ -z "$PASSWORD" ]; then PASSWORD=$(random_hex 12); MADE_PASSWORD=yes; fi
  valid_password "$PASSWORD" || die "the password must be 10 to 200 characters."
}

ask_account() {
  if [ "$ASK" = yes ] && [ -z "$EMAIL" ]; then
    say ""
    say "Your account, the owner of this Trace:"
    while :; do
      ask "Email" ""
      valid_email "$REPLY" && break
      say "That doesn't look like an email address."
    done
    EMAIL=$REPLY
    if [ -z "$NAME" ]; then ask "Your name" "${EMAIL%%@*}"; NAME=$REPLY; fi
    if [ -z "$WORKSPACE" ]; then ask "Team name" "My team"; WORKSPACE=$REPLY; fi
  fi
  EMAIL=${EMAIL:-admin@trace.local}
  NAME=${NAME:-${EMAIL%%@*}}
  WORKSPACE=${WORKSPACE:-My team}
  valid_email "$EMAIL" || die "\"$EMAIL\" doesn't look like an email address."
  choose_password
}

port_is_free() { # port_is_free ADDRESS:PORT, by asking Docker itself to open it
  if problem=$(docker run --rm -p "$1:80" --entrypoint true postgres:17-alpine 2>&1); then return 0; fi
  case $problem in
    *"already allocated"* | *"already in use"* | *"orts are not available"* | *"access permissions"*) return 1 ;;
  esac
  die "Docker could not open port ${1##*:}: $problem"
}

free_port() { # free_port FIRST -> $FOUND, the first free one of 50
  FOUND=$1
  while ! port_is_free "$BIND$FOUND"; do
    FOUND=$((FOUND + 1))
    [ "$FOUND" -lt $(($1 + 50)) ] || die "no free port from $1 to $FOUND. Pick one with --port."
  done
}

# A new install gets its own secrets and ports. Anything already set by hand is kept.
write_settings() {
  step "Making this install's own passwords and keys"
  umask 077
  [ -f .env ] || cp .env.example .env
  chmod 600 .env
  for secret in POSTGRES_PASSWORD:24 MQTT_SERVICE_PASSWORD:24 TRACE_SECRET_KEY:32; do
    key=${secret%%:*}
    case $(setting "$key") in "" | change-me*) set_setting "$key" "$(random_hex "${secret##*:}")" ;; esac
  done
  # Your account is created from inside, so nobody else ever gets to sign up first.
  set_setting ALLOW_SIGNUP false

  docker pull -q postgres:17-alpine >/dev/null || docker image inspect postgres:17-alpine >/dev/null 2>&1 ||
    die "Docker could not download postgres:17-alpine. Check the internet connection and run this again."
  BIND=127.0.0.1:
  [ "$LAN" = no ] || BIND=""
  if [ -n "$PORT" ]; then
    port_is_free "$BIND$PORT" || die "port $PORT is already in use. Pick another with --port."
    set_setting WEB_PORT "$BIND$PORT"
  elif [ "$LAN" = yes ] || ! chosen WEB_PORT; then
    free_port 8080
    set_setting WEB_PORT "$BIND$FOUND"
  fi
  web=$(setting WEB_PORT)
  web=${web##*:}
  if [ "$LAN" = yes ] || ! chosen INGEST_PORT; then
    if [ "$web" = 3001 ]; then free_port 3002; else free_port 3001; fi
    set_setting INGEST_PORT "$BIND$FOUND"
  fi
  if [ -n "$PUBLIC_URL_OPTION" ]; then
    set_setting PUBLIC_URL "$PUBLIC_URL_OPTION"
  elif ! chosen PUBLIC_URL; then
    set_setting PUBLIC_URL "http://localhost:$web"
  fi
  say "Saved in $(pwd)/.env. Keep that file: your data can't be opened without it."
}

wait_for() { # wait_for "what" SERVICE COMMAND...
  what=$1 service=$2
  shift 2
  tries=0
  until docker compose exec -T "$service" "$@" </dev/null >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -ge 90 ]; then
      docker compose logs --tail 30 "$service" >&2 || true
      die "$what didn't start; its last messages are above. Fix the cause and run this again, it continues where it stopped."
    fi
    sleep 2
  done
}

count_accounts() {
  table=$(docker compose exec -T postgres psql -U trace -d trace -tAc "SELECT to_regclass('public.accounts') IS NOT NULL" </dev/null) || return 1
  if [ "$table" = t ]; then
    docker compose exec -T postgres psql -U trace -d trace -tAc 'SELECT count(*) FROM accounts' </dev/null
  else
    echo 0
  fi
}

# Runs inside the API container, before Trace's port opens. The answers go in on stdin, so the
# password is in no process list.
create_account() {
  # shellcheck disable=SC2016 # JavaScript, not shell variables
  printf '%s\n' "$EMAIL" "$NAME" "$WORKSPACE" "$PASSWORD" | docker compose exec -T api node -e '
    const [email, name, workspaceName, password] = require("fs").readFileSync(0, "utf8").split("\n");
    fetch("http://localhost:3000/v1/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, name, workspaceName, password }),
    }).then(async (r) => {
      if (r.ok) return;
      const said = await r.json().catch(() => ({}));
      console.error([said.message ?? r.status].flat().join("; "));
      process.exit(1);
    });' || die "your account could not be created (the reason is above). Run this again to retry."
}

# For someone locked out: whoever can run Docker here can already read the database. It also
# signs that person out everywhere and ends their tokens.
reset_password() {
  [ "$HAS_DATA" = yes ] || die "there is no Trace installed in $(pwd)."
  choose_password
  printf '%s\n' "$RESET" "$PASSWORD" | docker compose exec -T api node dist/auth/reset-password-cli.js ||
    die "the password was not changed (the reason is above). Trace must be running and up to date: run install.sh to update it"
  say "New password set for $RESET."
  if [ "$MADE_PASSWORD" = yes ]; then say "  Password  $PASSWORD"; fi
}

# --- Updating an install that has data -------------------------------------------

# Uploaded files and screenshots can be many gigabytes, and an update never changes them.
FILES="doc_attachments item_attachments result_shots"

sql() { docker compose exec -T postgres psql -U trace -d trace -v ON_ERROR_STOP=1 -tAc "$1" </dev/null; }

# Which database changes this version brings: PENDING, and in MAJOR those that say "-- major:",
# which the version running now can't work with. See docs/ENGINE.md.
find_changes() {
  PENDING="" MAJOR=""
  applied=$(sql "SELECT version FROM schema_migrations") || die "the database refused the connection."
  for file in db/migrations/*.sql; do
    name=${file##*/}
    printf '%s\n' "$applied" | grep -Fqx "$name" && continue
    PENDING="$PENDING $name"
    if grep -Eiq '^-- *major:' "$file"; then MAJOR="$MAJOR $name"; fi
  done
}

# Keeps a copy of the database before it changes, and the newest three such copies.
back_up() {
  whole=$(sql "SELECT pg_database_size('trace') / 1024")
  files=0
  for table in $FILES; do
    size=$(sql "SELECT coalesce(pg_total_relation_size(to_regclass('public.$table')), 0) / 1024")
    files=$((files + size))
  done
  mkdir -p backups
  chmod 700 backups
  free=$(df -Pk backups | awk 'NR == 2 { print $4 }')
  # The copy is compressed, so it needs less than this. A gigabyte stays free for Trace itself.
  room=$((free - 1048576))
  needs=$whole
  file=backups/trace-$(date +%Y%m%d-%H%M%S)
  skip=""
  # A small update can't change files, so past a gigabyte of them it isn't worth copying them each time.
  if [ -z "$MAJOR" ] && { [ "$files" -gt 1048576 ] || [ "$whole" -gt "$room" ]; }; then
    needs=$((whole - files))
    for table in $FILES; do skip="$skip --exclude-table-data=public.$table"; done
    file=$file-without-files
  fi
  [ "$needs" -le "$room" ] ||
    die "there isn't room for a copy of the database: it needs up to $((needs / 1024)) MB and $((free / 1024)) MB is free. Nothing was changed. Free some space, or make your own copy (docs/INSTALL.md) and add --no-backup."
  file=$file.dump
  step "Backing up the database"
  # shellcheck disable=SC2086 # one option per word
  if ! (umask 077 && docker compose exec -T postgres pg_dump -U trace -Fc $skip trace </dev/null > "$file.part"); then
    rm -f "$file.part"
    die "the backup failed; the reason is above. Nothing was changed."
  fi
  mv "$file.part" "$file"
  say "Saved in $(pwd)/$file"
  if [ -n "$skip" ]; then
    say "NOT in it: uploaded files and screenshots ($((files / 1024)) MB). This update doesn't touch them."
    say "Never restore this copy over your database: that would delete them."
  fi
  # shellcheck disable=SC2012 # these names are ours: letters, digits, dots and dashes
  ls -1t backups/trace-*.dump | tail -n +4 | while IFS= read -r old; do rm -f "$old"; done
}

# Tags the images that run now, so the version you have can come back.
keep_version() {
  KEPT=""
  for container in $(docker compose ps -q); do
    name=$(docker inspect -f '{{.Config.Image}}' "$container")
    case $name in "$PROJECT"-*) ;; *) continue ;; esac
    docker tag "$(docker inspect -f '{{.Image}}' "$container")" "${name%%:*}:previous"
    KEPT="$KEPT ${name%%:*}"
  done
}

healthy() { # healthy TRIES: the API answers through the web app and no service keeps crashing
  tries=0
  # Only the services this install uses: a tunnel or runner someone stopped is not a failure.
  services=$(docker compose config --services)
  # shellcheck disable=SC2086 # one service per word
  until docker compose exec -T web wget -q -O /dev/null http://127.0.0.1/v1/auth/sso </dev/null >/dev/null 2>&1 &&
    sleep 3 && [ -z "$(docker compose ps -q --status restarting --status exited $services)" ]; do
    tries=$((tries + 1))
    [ "$tries" -lt "$1" ] || return 1
    sleep 2
  done
}

# nginx looks up the API's address once, and an update may have moved the API. A reload drops no one.
find_api() { docker compose exec -T web nginx -s reload </dev/null >/dev/null 2>&1 || docker compose restart web </dev/null; }

go_back() { # go_back "what happened"
  [ -z "$MAJOR" ] ||
    die "$1; its messages are above. This was a major update, so the version before can't run on the changed database. Fix the cause and run this again, it continues where it stopped. Or go back with the backup (docs/INSTALL.md)."
  [ -n "$KEPT" ] || die "$1; its messages are above. Fix the cause and run this again, it continues where it stopped."
  step "Putting back the version you had"
  for name in $KEPT; do docker tag "$name:previous" "$name:latest"; done
  docker compose up -d --no-build </dev/null
  find_api
  healthy 45 || die "$1, and the version before didn't start either. Your data is safe. See: docker compose logs"
  die "$1; its messages are above. The version you had is running again, with all your data. Run this again when there is a fix."
}

update() {
  find_changes
  if [ -n "$PENDING" ]; then
    if [ "$BACKUP" = yes ]; then back_up; fi
    step "Updating the database"
    # A small change only adds, so Trace stays open while it happens. A major one needs it closed.
    if [ -n "$MAJOR" ]; then
      say "This is a major update. Trace is closed until it is done."
      docker compose stop api ingest notifier </dev/null
    fi
    # Each file is applied whole or not at all.
    docker compose run --rm --no-deps -T api node dist/db/migrate-cli.js </dev/null || {
      before=$MAJOR
      find_changes
      [ "$MAJOR" = "$before" ] ||
        die "a database change failed; the reason is above. Part of this major update is done, so Trace stays closed. Fix the cause and run this again, it continues where it stopped. Or go back with the backup (docs/INSTALL.md)."
      [ -z "$MAJOR" ] || docker compose start api ingest notifier </dev/null
      die "a database change failed; the reason is above. The version you had is still running."
    }
  fi
  step "Starting the new version"
  docker compose up -d </dev/null || go_back "the new version didn't start"
  find_api
  if ! healthy 45; then
    docker compose logs --tail 30 api web >&2 || true
    docker compose ps -a >&2 || true
    go_back "the new version didn't work"
  fi
}

# The version this copy of the code is, when it is exactly a released one. Notes and pictures may differ.
released() {
  command -v git >/dev/null 2>&1 || return 1
  [ -e .git ] || return 1
  tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null) || return 1
  [ -z "$(git status --porcelain -- apps services db marketplace deploy/nginx docker-compose.yml 2>/dev/null)" ] || return 1
  git diff --quiet "$tag" -- apps services db marketplace deploy/nginx docker-compose.yml 2>/dev/null || return 1
  echo "${tag#v}"
}

# A released version is downloaded ready-made, which is quicker and needs less room than building it.
download_images() {
  [ "$BUILD" = no ] || return 1
  version=$(released) || return 1
  step "Downloading Trace $version"
  from=ghcr.io/$(echo "${REPO%%/*}" | tr '[:upper:]' '[:lower:]')
  for name in api web broker ingest notifier; do
    docker pull -q "$from/trace-$name:$version" >/dev/null 2>&1 || { say "It isn't there ready-made, so it is built here."; return 1; }
  done
  # All or none: these names are what Compose starts.
  for name in api web broker ingest notifier; do docker tag "$from/trace-$name:$version" "$PROJECT-$name"; done
}

start() {
  # Before the build gives their names to the new version.
  [ "$HAS_DATA" = no ] || keep_version
  download_images || {
    step "Building Trace (the first time takes a few minutes)"
    docker compose build </dev/null || die "the build failed; the reason is above. Run this again to retry."
  }

  step "Starting Trace"
  docker compose up -d postgres </dev/null
  wait_for "the database" postgres pg_isready -U trace -h 127.0.0.1
  accounts=$(count_accounts) ||
    die "the database refused the connection."
  if [ "$accounts" != 0 ]; then
    update
    return
  fi
  [ -n "$EMAIL" ] && [ -n "$PASSWORD" ] || ask_account
  # Even with sign-up off, Trace lets a new server's first account in.
  docker compose up -d --no-deps api </dev/null
  wait_for "the API" api node -e 'fetch("http://localhost:3000/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'
  create_account
  CREATED=yes
  docker compose up -d </dev/null
  wait_for "Trace" web wget -q -O /dev/null http://127.0.0.1/v1/auth/sso
}

finish() {
  web=$(setting WEB_PORT)
  web=${web:-8080}
  url=$(setting PUBLIC_URL)
  url=${url:-http://localhost:${web##*:}}
  say ""
  say "Trace is running."
  say ""
  say "  Open      $url"
  [ -z "$PUBLIC_URL_OPTION" ] || say "  Here      http://localhost:${web##*:}"
  if [ "$CREATED" = yes ]; then
    say "  Email     $EMAIL"
    if [ "$MADE_PASSWORD" = yes ]; then
      say "  Password  $PASSWORD"
      say ""
      say "Save this password now. It is not stored anywhere and won't be shown again."
    else
      say "  Password  the one you chose"
    fi
  fi
  if [ "$LAN" = yes ] && [ "$NEW" = yes ]; then
    say ""
    say "Other computers on your network open http://<this computer's IP>:${web##*:}"
    say "That address is not encrypted: use it only on a network you trust."
  fi
  if [ "$(setting ALLOW_SIGNUP)" = approval ]; then
    say ""
    say "Anyone may ask for an account here. You approve each one under Settings, Access requests."
  elif [ "$(setting ALLOW_SIGNUP)" != false ]; then
    say ""
    say "Anyone who can open this address can make an account. To stop that, set ALLOW_SIGNUP=false in .env and run this again."
  fi
  say ""
  say "In $(pwd):"
  say "  docker compose stop       stop Trace (your data stays)"
  say "  docker compose up -d      start it again"
  say "  docker compose logs -f    see what it is doing"
}

main() {
  EMAIL="" NAME="" WORKSPACE="" PORT="" DIR="" PUBLIC_URL_OPTION="" LAN=no ASK=yes
  PASSWORD=${TRACE_ADMIN_PASSWORD:-}
  CREATED=no MADE_PASSWORD=no NEW=no RESET="" BACKUP=yes BUILD=no
  while [ $# -gt 0 ]; do
    case $1 in
      --email | --name | --workspace | --port | --dir | --public-url | --reset-password)
        [ $# -ge 2 ] && [ -n "$2" ] || die "$1 needs a value."
        case $1 in
          --email) EMAIL=$2 ;;
          --name) NAME=$2 ;;
          --workspace) WORKSPACE=$2 ;;
          --port) PORT=$2 ;;
          --dir) DIR=$2 ;;
          --reset-password) RESET=$2 ;;
          --public-url) PUBLIC_URL_OPTION=${2%/} ;;
        esac
        shift 2 ;;
      --lan) LAN=yes; shift ;;
      --no-backup) BACKUP=no; shift ;;
      --build) BUILD=yes; shift ;;
      --yes | -y) ASK=no; shift ;;
      --help | -h) usage; exit 0 ;;
      *) usage >&2; die "unknown option $1" ;;
    esac
  done
  case $PORT in *[!0-9]*) die "--port needs a number." ;; esac
  # No terminal to ask on (a script, CI): same as --yes.
  if [ "$ASK" = yes ] && ! (: < /dev/tty) 2>/dev/null; then ASK=no; fi

  # Settings come from .env only; Compose would let these win over it.
  unset POSTGRES_PASSWORD MQTT_SERVICE_PASSWORD TRACE_SECRET_KEY ALLOW_SIGNUP WEB_PORT INGEST_PORT PUBLIC_URL \
    COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES

  check_docker
  find_code
  check_other_install
  if [ -n "$RESET" ]; then reset_password; return; fi
  if [ "$HAS_DATA" = no ]; then
    NEW=yes
    ask_account
    write_settings
  else
    say "Found your install in $(pwd). Your settings and data stay as they are."
    # The broker no longer starts with the example's password. Only .env holds it, so a new one is safe to make.
    case $(setting MQTT_SERVICE_PASSWORD) in change-me*) (umask 077; set_setting MQTT_SERVICE_PASSWORD "$(random_hex 24)") ;; esac
    [ -z "$PORT$PUBLIC_URL_OPTION" ] && [ "$LAN" = no ] ||
      say "(--port, --lan and --public-url only apply to a new install; change WEB_PORT and PUBLIC_URL in .env instead.)"
    PUBLIC_URL_OPTION=""
  fi
  start
  finish
}

# Last line on purpose: when piped into sh, nothing runs until the whole script has arrived.
main "$@"
