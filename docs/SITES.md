# Several sites

How to set up a new council, school or news site with one command, and how to run more than one.

## One site per install

Funa CMS has no multi-site mode: one database is one site, with its own people, content, theme and
plugins. To run several, run several installs. They can share the machine and the code, and nothing
else.

|                         | Separate installs (how Funa CMS works) | Multi-site (not offered)   |
| ----------------------- | -------------------------------------- | -------------------------- |
| A problem on one site   | Stays there                            | Can affect them all        |
| Accounts                | Each site has its own                  | Shared                     |
| Backups and restores    | One site at a time                     | All together               |
| Moving a site elsewhere | Copy its folder or database            | Pulled out of a shared one |
| Memory                  | About 280 MB a site                    | Less                       |
| Upgrades                | Update the code once, restart each     | Once                       |

For councils and schools, which are separate bodies with separate staff and records, separate installs
are usually what you'd want anyway. The memory figure is the server and website together, measured on
Windows with three small sites; allow more as traffic and uploads grow.

## Make a new site

From a copy of the source, after building once (see the install guide):

```sh
bun run new-site male-council --preset council --language dv \
  --email you@example.com --title "Malé Council" --timezone Indian/Maldives
```

It makes `sites/male-council/`, creates the database and the first admin, switches the preset on and
applies its starter pages, groups and menu. The password is shown once. To choose your own, set it in
`SITE_ADMIN_PASSWORD` first rather than typing it as an option, which your shell would remember.

| Option                    | What it does                                                     |
| ------------------------- | ---------------------------------------------------------------- |
| `--preset`                | `council`, `school` or `news`                                    |
| `--language`              | `en`, or `dv` for Dhivehi, right to left, with the Dhivehi theme |
| `--email`, `--admin-name` | The first admin                                                  |
| `--title`, `--timezone`   | The site's title and timezone                                    |
| `--url`                   | The public address, such as `https://male.example`               |
| `--port`                  | The server's port. The website takes the one 1300 above it       |
| `--database`              | A `postgres://` or libSQL address instead of a SQLite file       |

Running it again for the same site adds only what's missing. It never rewrites the site's settings
file, and never overwrites a page you've edited or brings back one you've deleted. It also takes a
second preset, such as news on a council site.

The Dhivehi wording in the presets is a draft. Have a native speaker read it before going live.

## What's in a site's folder

```
sites/male-council/
├── server.env   the address, secret, database, uploads folder and ports
├── site.env     the website's port, and where it finds the server
├── site.db      the content, people and settings
└── media/       uploads
```

`server.env` holds the secret that signs this site's sessions. Keep it private. `sites/` is left out
of Git and Docker images.

## Run it

The command prints these. From the repository's folder, in two terminals:

```sh
bun --env-file=sites/male-council/site.env apps/site/dist/server/entry.mjs
bun --env-file=sites/male-council/server.env apps/server/src/platform/bun.ts
```

A new site answers on `http://localhost:3101`, the next on 3102, and so on. On one computer,
browsers share sign-in cookies across ports, so signing in to one local site signs you out of another.
Sites on their own domains don't have this.

## On a live server

Give each site its address with `--url`, and run the command as the user the services run as. One pair
of systemd templates then serves every site:

```ini
# /etc/systemd/system/funa-cms@.service
[Unit]
Description=Funa CMS server for %i
After=network-online.target

[Service]
User=funa-cms
WorkingDirectory=/srv/funa-cms
ExecStart=/usr/local/bin/bun --env-file=/srv/funa-cms/sites/%i/server.env apps/server/src/platform/bun.ts
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/funa-cms-site@.service
[Unit]
Description=Funa CMS website for %i
After=network-online.target

[Service]
User=funa-cms
WorkingDirectory=/srv/funa-cms
ExecStart=/usr/local/bin/bun --env-file=/srv/funa-cms/sites/%i/site.env apps/site/dist/server/entry.mjs
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```sh
systemctl enable --now funa-cms@male-council funa-cms-site@male-council
```

The reverse proxy sends each domain to its own port. With Caddy:

```
male.example {
	reverse_proxy 127.0.0.1:3101
}

school.example {
	reverse_proxy 127.0.0.1:3102
}
```

Then set `TRUST_PROXY_HEADER=x-forwarded-for` in each `server.env`.

## With Docker

Give each site its own folder with the compose file and a `.env` with its own `BASE_URL`,
`AUTH_SECRET` and `PORT`, and start each under its own name, which keeps their data volumes apart:

```sh
docker compose -p male-council up -d
```

To apply a preset to a running container:

```sh
docker compose -p male-council exec server bun apps/server/src/cli/new-site.ts \
  --current --preset council --language dv --email you@example.com
```

This needs a release newer than 0.1.0. With 0.1.0, finish setup in the browser, turn the preset on
under **Plugins**, and press **Apply starter defaults** in its settings tab.

## Cloudflare Workers

Deploy the pair of Workers once per site, each with its own names, D1 database and R2 bucket. The
command can't reach D1, so finish setup in the browser and apply the preset in the admin.

## Backups and upgrades

For a SQLite site, back up the whole folder, copying the database with
`sqlite3 sites/male-council/site.db ".backup 'site-backup.db'"` so it's safe while the server runs.
For PostgreSQL, use one database per site and `pg_dump` each.

To upgrade, back up, then `git pull`, `bun install --frozen-lockfile`, build again and restart every
site. Each applies the database changes when it starts.
