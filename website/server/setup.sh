#!/bin/sh
# Puts runtrace.dev online from this server, or updates it. Safe to run again. It touches only its own
# two containers. Steps: website/README.md
set -eu
cd "$(dirname "$0")"
die() { printf '\n%s\n' "$*" >&2; exit 1; }

docker compose version >/dev/null 2>&1 || die "Docker with Compose is needed here."
problem=$(docker info 2>&1 >/dev/null) || die "Docker doesn't answer here, so nothing was started. It says:
$problem"

if [ ! -s .env ]; then
  printf 'Cloudflare tunnel token (it stays hidden as you paste): '
  trap 'stty echo' EXIT
  trap 'exit 130' INT TERM
  stty -echo
  IFS= read -r token
  stty echo
  printf '\n'
  # The whole command Cloudflare shows works too: the token is its last word.
  token=${token##* }
  case $token in
    eyJ*) ;;
    *) die "That isn't a tunnel token. It is the long text that starts with eyJ." ;;
  esac
  case $token in *[!a-zA-Z0-9+/=_-]*) die "That token has a character that doesn't belong in it. Copy it again." ;; esac
  (umask 077 && printf 'TUNNEL_TOKEN=%s\n' "$token" > .env)
fi

git pull --ff-only || die "The newest version could not be downloaded. The site was not changed."
docker compose up -d
docker compose restart site

tries=0
until docker compose logs tunnel 2>&1 | grep -q 'Registered tunnel connection'; do
  tries=$((tries + 1))
  if [ "$tries" -ge 30 ]; then
    docker compose logs --tail 15 tunnel >&2
    die "The tunnel did not connect; its messages are above. If the token is wrong, delete $(pwd)/.env and run this again."
  fi
  sleep 2
done
printf '\nThe tunnel is connected. Open https://runtrace.dev\n'
