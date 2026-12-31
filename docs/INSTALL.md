# Installing Trace

A fresh Trace on one computer with Docker, from nothing to signed in. For Kubernetes or a network
without internet, see [Self-hosting](SELF-HOSTING.md).

- [What you need](#what-you-need)
- [Install](#install): [macOS](#macos), [Windows](#windows), [Linux](#linux)
- [After the install](#after-the-install): teammates, other computers, email
- [Day to day](#day-to-day): start, stop, update, back up, move, remove
- [When something goes wrong](#when-something-goes-wrong)

## What you need

| | |
| --- | --- |
| Docker | [Docker Desktop](https://docs.docker.com/get-docker/) on a Mac or Windows PC, or Docker Engine with the Compose v2 plugin on Linux. It must be running. |
| A terminal | Any on Linux and macOS. On Windows, WSL. The install is tested by our checks on Linux only so far. |
| Internet | To download the code, the base images and packages the first time. Trace itself runs without it. |

Nothing else goes on your computer: Node, Go and Postgres all stay inside Docker.

## Install

### macOS

1. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/) and open it. Wait until it says it is running.
2. Open **Terminal** and run the [three lines below](#the-install-on-every-system). If macOS offers to install the command line tools for `git`, accept.

### Windows

1. In PowerShell, run `wsl --install`, and restart when it asks. This gives you Ubuntu.
2. Install [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/). In its settings, under **Resources > WSL integration**, turn on Ubuntu.
3. Open **Ubuntu** from the Start menu and run the [three lines below](#the-install-on-every-system) there. Keep the code in your Ubuntu home folder,
   not under `/mnt/c`, which is much slower.

Then open Trace in your normal Windows browser.

### Linux

1. Install [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin.
2. Let your user use it: `sudo usermod -aG docker $USER`, then sign out and in.
3. Run the three lines below.

### The install, on every system

**With git:**

```sh
git clone https://github.com/hiroksarker/trace.git
cd trace
./install.sh
```

**From a zip:** unzip it, open a terminal in that folder and run `sh install.sh`. No GitHub account is needed.

**With only the script:** `sh install.sh` in an empty folder downloads the code into `./trace`.

The script asks for your email, name, team name and a password (press Enter to have one made). The first
build takes a few minutes. It ends like this:

```
Trace is running.

  Open      http://localhost:8080
  Email     you@example.com
  Password  the one you chose
```

Open that address and sign in. You are the owner of the workspace.

### What the script does

1. Checks that Docker and Compose are there and running. It never installs or changes Docker.
2. Stops if another Trace already uses this folder's name, or its database is there without its `.env`.
3. Writes `.env`, readable by you only, with a database password, a broker password and an encryption key
   made at random for this install.
4. Picks the first free port from 8080, and from 3001 for CI results, open to this computer only.
5. Builds the images and starts the database and the API, with no port open yet.
6. Creates your account, turns sign-up off, then starts everything else.

If it stops part way, fix what it says and run it again. It continues from there.

### Where everything is

| What | Where |
| --- | --- |
| Tickets, tests, pages, files, accounts | The Postgres database, in the Docker volume `trace_pgdata` (the folder's name, then `_pgdata`) |
| Passwords and keys of this install | `.env` in Trace's folder |
| Copies made before an update | `backups/` in Trace's folder |
| Settings of the `trace` command | `~/.config/trace/config.json` on the computer that uses it |
| What a person can read offline | Their own browser, until they sign out |

### Options

| Option | What it does |
| --- | --- |
| `--email`, `--name`, `--workspace` | Your account and team, without being asked. |
| `--port 9000` | The port to open Trace on. |
| `--lan` | Let other computers on your network open Trace. |
| `--domain trace.example.com` | Open Trace at your own domain, through a Cloudflare Tunnel. [How](SELF-HOSTING.md#your-own-domain) |
| `--public-url https://trace.example.com` | The address people open, when your own domain and HTTPS proxy sit in front. |
| `--dir trace2` | Where to download the code, when the script runs on its own. |
| `--yes` | Ask nothing. Without `--email` the account is `admin@trace.local`; without a password, one is made and shown once. |
| `--reset-password EMAIL` | Give someone who can't sign in a new password. |

`TRACE_ADMIN_PASSWORD` in the environment sets the password without being asked. For an install with nobody at the keyboard:

```sh
./install.sh --yes --email you@example.com --workspace "My team"
```

## After the install

### Add a teammate

Open **People** from the settings menu (the gear), type their email and a role, and press **Invite**. Trace shows
a link that works once, for 7 days: send it to them, and they choose their own password. With [email set
up](CONFIGURATION.md#email-notifications), Trace sends it to them too.

A link starts with the address you have open. If that is `localhost`, it works on this computer only, so first
[let other computers in](#let-other-computers-in) and open Trace at that address.

The same page changes roles, makes a link for someone who forgot their password, and removes people. Everyone
changes their own password from the menu under their initials.

### Let other computers in

- **Same network:** install with `--lan`. For an install you already have, change `WEB_PORT=127.0.0.1:8080` to
  `WEB_PORT=8080` in `.env` and run `./install.sh`. This address is plain http, so use it only on a network you trust.
- **From anywhere, for a while:** `docker compose --profile share up -d` makes a public https address, shown in
  Security settings. `docker compose stop share` closes it.
- **For good, on your own domain:** [use a Cloudflare Tunnel](SELF-HOSTING.md#your-own-domain). Or put a proxy with HTTPS in front of the port and set `PUBLIC_URL` in `.env` to that address.

### Email, sign-in with Google, Microsoft or SAML, and the rest

Edit `.env` and run `./install.sh` again. [Configuration](CONFIGURATION.md) explains every setting. Jira,
Confluence, TestRail, GitHub and AI keys are set inside Trace, not in `.env`.

## Day to day

Run these in Trace's folder.

| To | Run |
| --- | --- |
| Stop | `docker compose stop` |
| Start again | `docker compose up -d` |
| See what is running | `docker compose ps` |
| Read the messages of one part | `docker compose logs api` |
| Update | `git pull && ./install.sh` |

An update keeps `.env` and your data. If the new version changes the database, the script copies the database to `backups/`
first, and keeps the newest three copies. If the new version doesn't start, the one you had comes back by itself.
[What an update does](ENGINE.md#what-an-update-does) has the steps. A copy named `-without-files` leaves out uploaded files
and screenshots: **never restore that one over your database**, because it would delete them. Add `--no-backup` if you
make your own copy.

From a zip, unzip the new
version over the same folder and run `./install.sh`.

### Back up

Two files hold everything: the database and `.env`. Keep them together, somewhere private: `.env` has the key
that opens saved Jira, TestRail, GitHub and AI credentials.

```sh
docker compose exec -T postgres pg_dump -U trace -Fc trace > trace.dump
cp .env trace.env
```

### Restore, or move to another computer

In a fresh copy of the code that has no Trace running yet, with the two files beside it:

```sh
cp trace.env .env && chmod 600 .env
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U trace -d trace < trace.dump
./install.sh
```

### Go back after a major update

A major update closes Trace while it changes the database, and the script says so. To go back, restore the copy from
`backups/` as above, into a folder with the older code. What people did since the update isn't in it.

### Remove

`docker compose down` removes Trace's containers and keeps the data. `docker compose down -v` also **deletes the
database for good**, so back up first.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| Docker isn't running | Open Docker Desktop and wait until it says it is running, or on Linux `sudo systemctl start docker`. |
| Your user may not use Docker | `sudo usermod -aG docker $USER`, then sign out and in. |
| The code could not be downloaded | Check the internet connection and run it again, or use a zip of the code. For a private copy, run `gh auth login` first. |
| `429 Too Many Requests` while building | Docker Hub limits downloads without an account. Run `docker login`, or wait and run the script again. |
| Another install named "trace" runs from ... | You already have a Trace. To update it, run `install.sh` in that folder. For a second one, use a folder with another name. |
| There is already a Trace database, but no .env | Put that install's `.env` back. Without its password the script won't touch the database. |
| The port is already in use | Leave `--port` out to get a free one, or choose another. |
| The API didn't start | The script shows its last messages. `docker compose logs api` has the rest. |
| Someone forgot their password | An admin makes a link under People, **Reset password**. |
| The only owner forgot theirs | `./install.sh --reset-password you@example.com`. It also signs that person out everywhere. |
