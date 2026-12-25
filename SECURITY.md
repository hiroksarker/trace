# Security policy

## Report a problem

**Please don't open a public issue, discussion or pull request for a security problem.** Use GitHub's private form instead:
[Report a vulnerability](https://github.com/hiroksarker/trace/security/advisories/new). Only the maintainer sees it.

Say what an attacker could do, the steps to repeat it, and the version or commit. Leave out real passwords, tokens, tickets
and people's data.

Trace is looked after by one person, so an answer can take some days. You will hear whether the problem is confirmed, and
when a fix is out. You are credited in the advisory unless you would rather not be.

## Which versions get fixes

Trace is early (v0.1). Fixes go into the newest code on `main`. To get them, run `git pull && ./install.sh`.

## Testing

Test only a Trace you run yourself, with made-up data. Never test someone else's, and don't try to overload it.

## Running Trace safely

- Put Trace behind HTTPS before you open it to the internet.
- Leave `ALLOW_SIGNUP` off, and invite people.
- Make your own random value for every password and key in `.env`. `./install.sh` does this for you.
- Turn on two-step sign-in or single sign-on for the workspace, under **Security**.

[Self-hosting](docs/SELF-HOSTING.md) and [Configuration](docs/CONFIGURATION.md) have the details.
