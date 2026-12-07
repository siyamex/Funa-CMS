# Deploying Funa CMS

Funa CMS is two programs:

- **The server** (`apps/server`): the API, the admin at `/admin/`, uploads at `/media/`, feeds, sitemaps
  and `robots.txt`. It runs the database migrations, publishes scheduled posts, and passes every other
  address to the website. Readers and editors only ever talk to it.
- **The website** (`apps/site`): draws each page with the active theme, asking the server for what's on
  it. It holds nothing of its own, so it can be restarted or replaced at any time.

There are three ways to run them. Pick one:

|                 | Your own server                          | Docker                  | Cloudflare Workers         |
| --------------- | ---------------------------------------- | ----------------------- | -------------------------- |
| Runs on         | Any Linux machine with Bun               | Any machine with Docker | Cloudflare's network       |
| Database        | SQLite file, Postgres or hosted libSQL   | Same                    | D1                         |
| Uploads         | Local folder or any S3-compatible bucket | Same                    | R2                         |
| Resized images  | sharp                                    | sharp                   | Cloudflare Images          |
| Scheduled posts | Every minute, in the server              | Same                    | Cron Trigger, every minute |

Whichever you choose, read [Before going live](#before-going-live) and [Backups](#backups) too.

## Settings everyone needs

Set these as environment variables (or in `.env` for your own server). Every other setting, and what
each does, is in [`.env.example`](.env.example).

| Setting              | What it is                                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BASE_URL`           | The site's public address, such as `https://example.com`. Links, feeds and sign-in cookies use it, so it must be exactly what readers type.                                                                                    |
| `AUTH_SECRET`        | Signs sign-in sessions: at least 32 random characters, kept secret, and never changed once the site is live (changing it signs everyone out). Make one with `bun -e "console.log(crypto.randomUUID() + crypto.randomUUID())"`. |
| `SETUP_TOKEN`        | Creates the first admin account, once. Leave it empty on your own server or Docker and the server prints a one-time token when it starts. On Workers, set it as a secret.                                                      |
| `TRUST_PROXY_HEADER` | Behind a reverse proxy, the header holding the reader's address. See [Behind a reverse proxy](#behind-a-reverse-proxy).                                                                                                        |

After the first start, open `BASE_URL/admin/`, enter the setup token, and create your account. The
token stops working once an admin exists.

## The quickest way: the released Docker images

Save [deploy/docker-compose.yml](deploy/docker-compose.yml) (also attached to each release), put
`BASE_URL` and `AUTH_SECRET` in a `.env` file beside it, and run `docker compose up -d`. Nothing to
clone or build.

## Your own server, with Bun

You need [Bun](https://bun.sh) 1.3 or newer, and about 1 GB of memory. On a fresh Linux machine:

```sh
git clone <your copy of this repository> /srv/funa-cms
cd /srv/funa-cms
bun install --frozen-lockfile
bun run --filter @funa-cms/admin build
bun run --filter @funa-cms/site build
cp .env.example .env     # then set BASE_URL, AUTH_SECRET and TRUST_PROXY_HEADER
```

By default the database is `data/site.db` and uploads go in `data/media/`, both under the folder you
cloned into. Keep the server on `HOST=127.0.0.1` and put a reverse proxy in front of it for HTTPS.

Run both programs as services, so they start with the machine and restart if they stop. With systemd,
as a user of their own (`useradd --system --home /srv/funa-cms funa-cms`, then `chown -R`
the folder to it):

```ini
# /etc/systemd/system/funa-cms.service
[Unit]
Description=Funa CMS server
After=network-online.target

[Service]
User=funa-cms
WorkingDirectory=/srv/funa-cms
ExecStart=/usr/local/bin/bun --env-file=/srv/funa-cms/.env apps/server/src/platform/bun.ts
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```ini
# /etc/systemd/system/funa-cms-site.service
[Unit]
Description=Funa CMS website
After=network-online.target

[Service]
User=funa-cms
WorkingDirectory=/srv/funa-cms
ExecStart=/usr/local/bin/bun apps/site/dist/server/entry.mjs
Restart=always
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=4321 API_URL=http://127.0.0.1:3000

[Install]
WantedBy=multi-user.target
```

Then `systemctl enable --now funa-cms funa-cms-site`, and
`journalctl -u funa-cms` shows the setup token. Use the path `which bun` gives in `ExecStart`.

**Upgrading:** `git pull`, `bun install --frozen-lockfile`, build the admin and the website again as
above, then `systemctl restart funa-cms funa-cms-site`. Migrations run when the server
starts (`AUTO_MIGRATE=true`), so nothing else is needed. Back up first.

### Behind a reverse proxy

[Caddy](https://caddyserver.com) gets and renews HTTPS certificates by itself:

```
example.com {
	reverse_proxy 127.0.0.1:3000
}
```

with `TRUST_PROXY_HEADER=x-forwarded-for`. Caddy replaces any `X-Forwarded-For` a reader sends with
their real address, so it can be trusted.

With nginx, pass the address in a header of its own, since nginx's usual `X-Forwarded-For` setting adds
to whatever the reader sent, and the server reads the first address:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 100m;
}
```

with `TRUST_PROXY_HEADER=x-real-ip`. Behind Cloudflare's proxy, with the server reachable only through
it, use `TRUST_PROXY_HEADER=cf-connecting-ip`.

Never set `TRUST_PROXY_HEADER` when the server is reachable directly: anyone could then send a made-up
address and get around the limits on signing in and on forms.

## Docker

`Dockerfile` builds two images from this repository, the server and the website, and `compose.yaml`
runs them together, with the database and uploads in a volume. Put the settings in a `.env` file
beside `compose.yaml`:

```sh
BASE_URL=https://example.com
AUTH_SECRET=<at least 32 random characters>
```

then:

```sh
docker compose up -d --build
docker compose logs server     # the one-time setup token
```

The server listens on port 3000 (`PORT` changes the port on the host). Put a reverse proxy in front for
HTTPS, as above, and set `TRUST_PROXY_HEADER` in `.env`. The server passes readers' pages to the
website container itself, so only the server needs to be reachable.

Every setting in `compose.yaml` can be set in `.env`: uploads to a bucket (`MEDIA_STORAGE=s3` and the
`S3_*` settings), email (`MAIL_*`), a shared cache (`REDIS_URL`), and so on.

**PostgreSQL** instead of SQLite: set in `.env`

```sh
POSTGRES_PASSWORD=<a password>
DATABASE_URL=postgres://funa_cms:<the same password>@postgres:5432/funa_cms
```

and start with `docker compose --profile postgres up -d --build`.

**Upgrading:** pull the new code, then `docker compose up -d --build`. Migrations run when the server
starts. The images run as an unprivileged user, and `/ready` (the server) and `/` (the website) are
their health checks.

## Cloudflare Workers

The server and the website each become a Worker; D1 holds the database, R2 the uploads, and
Cloudflare Images makes the resized copies. You need a Cloudflare account with a paid Workers plan:
checking a password at sign-in takes more CPU time than the free plan allows. From `apps/server`:

```sh
bun x wrangler login
bun x wrangler d1 create funa-cms           # paste the database_id into wrangler.toml
bun x wrangler r2 bucket create funa-cms-media
bun x wrangler secret put AUTH_SECRET
bun x wrangler secret put SETUP_TOKEN
bun run d1:migrate:remote
```

In `apps/server/wrangler.toml`, set `BASE_URL` under `[vars]` to the address the site will have. Then
deploy, in this order, because the two Workers bind to each other:

1. The server: `bun run deploy:worker` in `apps/server`, with the `[[services]]` block in its
   `wrangler.toml` still commented out. It builds the admin and deploys both.
2. The website: `bun run deploy:worker` in `apps/site`.
3. Uncomment the `[[services]]` block in `apps/server/wrangler.toml`, and deploy the server again.

Readers then reach everything at the server Worker's address. To use your own domain, add it to the
server Worker under Workers & Pages › Settings › Domains & Routes in the Cloudflare dashboard, and set
`BASE_URL` to it.

Optional, in `apps/server/wrangler.toml`:

- **A shared cache:** create a KV namespace (`bun x wrangler kv namespace create CACHE`) and
  uncomment the `[[kv_namespaces]]` block. Without it, each Worker instance caches in its own memory.
- **Email:** add `MAIL_PROVIDER` and `MAIL_FROM` under `[vars]`, and
  `bun x wrangler secret put MAIL_API_KEY`.
- **Uploads from the bucket's own domain:** set `MEDIA_PUBLIC_URL` under `[vars]`.

**Upgrading:** pull the new code, `bun install --frozen-lockfile`, then `bun run d1:migrate:remote`
(Workers can't migrate at startup), and deploy the server and the website again.

## Before going live

- `BASE_URL` is the real address, with `https://`.
- `AUTH_SECRET` is long, random and stored somewhere safe. Losing it signs everyone out; leaking it
  lets anyone forge a session.
- `TRUST_PROXY_HEADER` is set only if a reverse proxy is the sole way in, as above.
- `ALLOW_REGISTRATION` stays `false` unless readers should make their own accounts.
- Email is set up (`MAIL_PROVIDER`), so people can reset forgotten passwords and be invited, sign-ups
  confirm their address, and forms send notices. Without it, an administrator sets every password.
- Under Settings › General, untick **Ask search engines not to index this site** once it's ready.
- More than one server process sharing a database: set `AUTO_MIGRATE=false` and migrate as a deploy
  step (`bun run --filter @funa-cms/db db:migrate`), keep uploads in a bucket rather than a local
  folder, and share the cache with `REDIS_URL`.

## Backups

Keep copies of the database and the uploads, somewhere other than the server.

- **SQLite:** with `sqlite3` installed, `sqlite3 data/site.db ".backup 'site-backup.db'"` copies it
  safely while the server runs. Copying the file itself is only safe with the server stopped.
- **PostgreSQL:** `pg_dump`, as for any Postgres database.
- **D1:** `bun x wrangler d1 export funa-cms --remote --output=site-backup.sql` in `apps/server`.
- **Uploads:** the `data/media` folder (or the Docker `data` volume), or your bucket's own copying.

**Import and export**, in the admin, also downloads the whole site as one file: settings, posts and
pages with their drafts, terms, comments and the media library's details. It's a way to move a site or
keep a readable copy, but it isn't a full backup: it leaves out passwords, what's sent with forms and
the uploaded files themselves.

## What has been checked

- The server and the website were run from a clean copy of the repository, set up exactly as the
  Dockerfile does (a full install to build, then a production-only install with the built files), with
  the images' settings: the database migrates, the setup token is printed, the first account signs
  in, an upload is resized, the admin and pages are served through the server, and feeds work. That
  was on Windows: Docker itself, the `oven/bun` Linux images and sharp's Linux build haven't been run.
- Both Workers build and bundle with `wrangler deploy --dry-run` (the server is about 670 KB compressed,
  the website about 200 KB), all eight migrations apply to a local D1 database, and both Workers run
  together in Miniflare in the test suite. Nothing has been deployed to a real Cloudflare account.
- Once the repository is on GitHub, its checks (`.github/workflows/ci.yml`) build both Docker images on
  Linux and run them with SQLite and with Postgres on every push: setup, sign-in, the admin, the
  website through the server, feeds, sharp, and that they run as an unprivileged user. They also
  bundle both Workers and apply every migration to a local D1 database.
