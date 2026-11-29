# Security

## Reporting a problem

Please don't report security problems in public issues, pull requests or discussions: that tells
attackers about them before sites can be fixed.

Report them privately instead, through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**, or go straight to
[the private report form](https://github.com/siyamex/Funa-CMS/security/advisories/new). Only the
maintainers can read what you send.

Please include:

- what an attacker could do, and what they'd need first (an account? which role?);
- the steps to show it, on which platform (Bun, Docker or Cloudflare Workers) and database;
- the commit or release you found it in.

We'll reply as soon as we can, work on a fix with you, and say when it's published. You'll be credited
in the advisory unless you'd rather not be.

## Which versions are looked after

Until the first numbered release, only the latest code on the `main` branch gets security fixes.

## What's in scope

Anything in this repository: the server and its API, the admin, the website and themes, the
importers, the theme kit and the plugin SDK. Problems in a plugin or theme someone else publishes
belong to its author, and problems in a dependency to that project, though we'd like to know about
either if it affects sites running Funa CMS.

## Running a site safely

[DEPLOYING.md](DEPLOYING.md) has a checklist for going live. In short: keep `AUTH_SECRET` secret, run
behind HTTPS, set `TRUST_PROXY_HEADER` only when a reverse proxy is the only way in, keep up to date, and
keep backups.
