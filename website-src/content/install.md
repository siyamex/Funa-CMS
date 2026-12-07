# Install Funa CMS

Funa CMS is two programs. **The server** has the API, the admin at `/admin/`, uploads, feeds and
sitemaps. **The website** draws each page with your theme. Readers and editors only ever talk to the
server. Pick one of the three ways below.

## With Docker

The quickest way. You need Docker with Compose; there's nothing to clone or build.

1. Make an empty folder and download
   [docker-compose.yml](https://github.com/siyamex/Funa-CMS/releases/latest/download/docker-compose.yml)
   into it.
2. Beside it, make a file called `.env`:

```sh
BASE_URL=http://localhost:3000
AUTH_SECRET=replace-this-with-at-least-32-random-characters
```

3. Start it, and read the one-time setup token:

```sh
docker compose up -d
docker compose logs server
```

4. Open <http://localhost:3000/admin/>, enter the token and create your account.

The database and uploads are kept in a Docker volume called `data`. The ready-built images are for
64-bit Intel and AMD machines.

**PostgreSQL instead of SQLite:** add these to `.env`, then start with
`docker compose --profile postgres up -d`.

```sh
POSTGRES_PASSWORD=choose-a-password
DATABASE_URL=postgres://funa_cms:choose-a-password@postgres:5432/funa_cms
```

## From the source, on your own computer

You need [Bun](https://bun.sh) 1.3 or newer and Git.

```sh
git clone https://github.com/siyamex/Funa-CMS.git
cd Funa-CMS
bun install
cp .env.example .env
```

Open `.env` and set `AUTH_SECRET` to at least 32 random characters. This command makes some:

```sh
bun -e "console.log(crypto.randomUUID() + crypto.randomUUID())"
```

Then build, and start the two programs in two terminals:

```sh
bun run --filter @funa-cms/admin build
bun run --filter @funa-cms/site build
bun run --filter @funa-cms/site start      # terminal 1: the website
bun run --filter @funa-cms/server start    # terminal 2: the server
```

The server creates a SQLite database at `data/site.db` and prints the setup token. Open
<http://localhost:3000/admin/>.

## A live server

On a Linux machine with about 1 GB of memory, follow the steps above in a folder such as
`/srv/funa-cms`, set `BASE_URL` to your real `https://` address, and run both programs as services.
With systemd:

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

```sh
systemctl enable --now funa-cms funa-cms-site
journalctl -u funa-cms     # shows the setup token
```

Put a reverse proxy in front for HTTPS. [Caddy](https://caddyserver.com) gets certificates by itself:

```
example.com {
	reverse_proxy 127.0.0.1:3000
}
```

and set `TRUST_PROXY_HEADER=x-forwarded-for` in `.env`. Never set it when the server can be reached
directly, since anyone could then fake their address.

## Cloudflare Workers

The server and website each become a Worker, with D1 for the database and R2 for uploads. It needs a
paid Workers plan. The steps are in the
[deployment guide](https://github.com/siyamex/Funa-CMS/blob/main/DEPLOYING.md#cloudflare-workers).

## First steps in the admin

1. **Settings → General:** the site's name, address, language and direction.
2. **Theme:** choose one of the seven, and its colours and fonts.
3. **Plugins:** turn on a preset (Council, School or News), SEO or social sign-in. Then reload.
4. For a preset, open its tab under **Settings** and press **Apply starter defaults**. Or make the
   whole site with one command: see [several sites](sites.html).
5. **Menus:** arrange the links.
6. **Users:** invite your team. Invitations need email set up.

## Settings in `.env`

| Setting                                      | What it is                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| `BASE_URL`                                   | The site's public address. Required                                    |
| `AUTH_SECRET`                                | At least 32 random characters, kept secret. Required                   |
| `DATABASE_URL`                               | `file:./data/site.db` by default, or a `postgres://` or libSQL address |
| `MEDIA_STORAGE`                              | `s3` to keep uploads in a bucket, with the `S3_*` settings             |
| `MAIL_PROVIDER`, `MAIL_API_KEY`, `MAIL_FROM` | Email, for invitations, password resets and form notices               |
| `ALLOW_REGISTRATION`                         | `true` lets readers make their own accounts                            |
| `REDIS_URL`                                  | A shared page cache for several servers                                |

Every setting is explained in
[.env.example](https://github.com/siyamex/Funa-CMS/blob/main/.env.example).

## Backups and upgrades

Back up the database and the uploads, somewhere other than the server. For SQLite,
`sqlite3 data/site.db ".backup 'site-backup.db'"` copies it safely while the server runs. For
PostgreSQL use `pg_dump`.

To upgrade, back up first. With Docker, set `FUNA_CMS_VERSION` in `.env` to the new version and run
`docker compose up -d`. From the source, `git pull`, `bun install --frozen-lockfile`, build again and
restart. Database changes are applied when the server starts.
