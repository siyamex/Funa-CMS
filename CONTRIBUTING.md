# Contributing to Funa CMS

Thank you for helping. Bug reports, fixes, themes, plugins, translations and documentation are all
welcome. By taking part, you agree to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting a problem

Open an issue with what you did, what you expected, and what happened instead, plus the platform
(Bun, Docker or Cloudflare Workers) and the database (SQLite, Postgres or D1). Screenshots help with
anything in the admin or the page builder.

**Security problems are different:** never report them in a public issue. See [SECURITY.md](SECURITY.md).

## Getting set up

You need [Bun](https://bun.sh) 1.3 or newer.

```sh
bun install
cp .env.example .env               # then set AUTH_SECRET
bun run --filter @funa-cms/admin build
bun run --filter @funa-cms/site build
bun run --filter @funa-cms/site start      # the website
bun run --filter @funa-cms/server dev      # the server, restarting on changes
```

The admin also has a dev server with instant reloads: see "Working on the admin" in the
[README](README.md), which also describes how the repository is laid out.

## Checking your change

```sh
bun run check
```

runs the linter (Biome), the type checker, every test and the migration consistency check, one task
at a time. Run it before opening a pull request; the same checks run on GitHub for every pull request.

The tests run against all three databases: libSQL (SQLite), Cloudflare D1 (through Miniflare) and
Postgres (through PGlite). PGlite takes about 1.2 GB of memory, so the full run needs about 2 GB free.
To run one file against one database, give a pattern that starts with the database's name:

```sh
cd apps/server
bun test test/posts.test.ts --test-name-pattern '^libsql'
```

## What a good change looks like

- **Tests come with it.** A fix has a test that fails without it; a feature has tests for what it does
  and for what it refuses. Tests talk to a real server and database, not mocks, wherever they can.
- **It's finished.** No placeholder code, no "TODO" left for later, and the awkward cases handled: empty
  values, very long ones, someone without permission, a database that says no.
- **It works on every platform.** Bun and Workers, SQLite, D1 and Postgres. Use `commonQueries(handle)`
  for database access; D1 has no interactive transactions, so batch writes with `atomicWrite`.
- **Permissions are checked on the server.** The admin may hide what someone can't do, but the API is
  what refuses it.
- **Public content stays fast.** A write that changes what visitors see bumps the right cache tags, in
  the same write where possible.
- **The style is Biome's.** `bun run lint:fix` formats and fixes most of it. Files use LF line endings.
- **Words are plain.** Messages people see say what happened and what to do, without jargon. The same
  goes for comments and documentation.

## Changing the database

Edit both schemas, `packages/db/src/schema/sqlite.ts` and `packages/db/src/schema/postgres.ts`, then
`bun run db:generate` makes a new migration for each. Never edit a migration that has been published:
sites have already run it. `packages/db/test/parity.test.ts` checks the two schemas agree.

## Pull requests

- Keep each pull request to one change, and say what it does and why.
- Update the README or [DEPLOYING.md](DEPLOYING.md) when behaviour or setup changes.
- A maintainer reviews it; the automated checks must pass before it's merged.

## Licence

Funa CMS is licensed under the GNU General Public License, version 3 or later
([LICENSE](LICENSE)). By contributing, you agree that your contribution is licensed the same way, and
that you have the right to submit it.
