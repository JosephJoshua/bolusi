# Production server

One Ubuntu 24.04 VPS (2 vCPU, 4 GB, Jakarta or Singapore) runs everything. The kit is in `deploy/`.

- **Caddy** ends TLS for `api.bolusi.id`, `bolusi.id` and `app.bolusi.id` (the back office in a
  browser) and passes all three to the server.
- **systemd** runs the server (`bolusi-server`), restarts it when it stops, and alerts after five
  crashes in five minutes.
- **PostgreSQL 16** runs on the same machine, reachable from localhost only.
- **Media** (photos, videos) goes to an S3-compatible bucket.
- **Backups** go to a second bucket, encrypted: every change within about a minute, and a full
  archive every night at 03:00 WIT. A restore drill runs every Monday at 04:00 WIT.
- **Alerts** go to one URL, such as an [ntfy](https://ntfy.sh) topic on the owner's phone. They cover
  server errors, crashes, failed backups, changes that do not reach the bucket and failed drills. A passed drill also sends a quiet note
  each week, so a silent week means something is wrong.

## What the owner sets up

1. A VPS with Ubuntu 24.04 and SSH access as root.
2. DNS A records for `api.bolusi.id`, `bolusi.id` and `app.bolusi.id` pointing at the VPS.
3. Two buckets with their own access keys at S3-compatible providers, such as Cloudflare R2 or
   Backblaze B2. Use one bucket for media and one for backups, ideally at a different provider
   than the VPS. Turn on object versioning or lock (30 days) for the backup bucket, so a
   broken-into server cannot erase the backups.
4. An Expo access token (expo.dev, Account settings, Access tokens).
5. An alert URL: install the ntfy app and subscribe to a long random topic name. Anyone who
   knows the name can read the alerts, which carry error details, so treat it as a password.
6. Optional: AI provider keys (see [AI features](ai.md)).

## First setup

```sh
curl -fsSL https://raw.githubusercontent.com/JosephJoshua/bolusi/main/deploy/setup-host.sh | sudo bash
sudo cat /etc/bolusi/backup-passphrase   # save it in your password manager now
sudo nano /etc/bolusi/server.env         # fill in the FILL IN lines
sudo nano /etc/bolusi/backup.env         # the backup bucket
sudo /srv/bolusi/app/deploy/deploy.sh main
sudo /srv/bolusi/app/deploy/run.sh provision-tenant --tenant-name "..." --store-name "..." \
  --owner-name "..." --owner-login ...
sudo systemctl restart bolusi-server     # it reads the new business's system key at start
```

`setup-host.sh` installs the packages, Node 22 (checksum verified), a swap file, the `bolusi` user,
the database and a firewall that allows only SSH, HTTP and HTTPS. It also writes
`/etc/bolusi/server.env` with a fresh `PAYMENT_SECRETS_KEY` and the backup passphrase. The first
`deploy.sh` gives the server's own database login a random password and writes `DATABASE_URL`.

Build the phone and PC apps with `BOLUSI_API_URL=https://api.bolusi.id`. Slips print the
customer link under the same address. Use `https://bolusi.id` instead for shorter slip links: the
server answers on both.

### server.env

| Name                  | Value                                                      |
| --------------------- | ---------------------------------------------------------- |
| `DATABASE_URL`        | written by the first deploy                                |
| `PUBLIC_URL`          | `https://api.bolusi.id`                                    |
| `TRUSTED_PROXY_CIDRS` | `127.0.0.1` (Caddy)                                        |
| `SYSTEM_KEY_DIR`      | `/var/lib/bolusi/system-keys`; `run.sh` provisions into it |
| `WEB_DIR`             | `/srv/bolusi/app/apps/web/dist`                            |
| `COPY_DIR`            | `/var/lib/bolusi/copies`; not backed up, rebuilt as needed |
| `PAYMENT_SECRETS_KEY` | generated; it is in every backup                           |
| `APP_UPDATES_REPO`    | `JosephJoshua/bolusi`                                      |
| `EXPO_ACCESS_TOKEN`   | required                                                   |
| `MEDIA_S3_*`          | required: endpoint, region, bucket, key id, secret         |
| `ALERT_URL`           | https URL that takes a plain-text POST                     |
| `AI_*`                | optional                                                   |
| `WEB_PUSH_*`          | `PUBLIC_KEY`, `PRIVATE_KEY`, `SUBJECT`; see below          |

A blank line means unset. Meanings are in [Server configuration](architecture.md#server-configuration).

Browser notifications for the web app need a key pair, made once and kept (with a new pair each
browser subscribes again the next time it opens):
`pnpm --filter @bolusi/server web-push-keys` prints `WEB_PUSH_PUBLIC_KEY` and
`WEB_PUSH_PRIVATE_KEY`; add `WEB_PUSH_SUBJECT=mailto:<owner address>`. Unset, browsers offer no
notifications.

## Deploy

```sh
sudo /srv/bolusi/app/deploy/deploy.sh <tag, branch or commit>
```

It switches to that commit's own copy of the script, builds the server and the web pages
(`deploy/build.sh`, which CI also runs in a clean checkout), backs up, migrates, installs the units and the
Caddyfile from that checkout, restarts the server and waits for `/v1/public/health`. Migrations run
as the database superuser over the local socket. The server itself connects as `bolusi_app`,
under row-level security. Migrations only go forward: undo a bad one by restoring the backup the
deploy just made. Logs: `journalctl -u bolusi-server -f`.

## Backups

Two kinds, both in the backup bucket and both encrypted with the passphrase:

- **The history** ([pgBackRest](https://pgbackrest.org)). PostgreSQL sends every change within a
  minute, on top of a copy made each night (full once a week). Two weeks are kept. Losing the
  machine loses at most the last minute, and the devices send that again. While the bucket is out
  of reach the changes wait on the disk, up to 8 GB (more than eight hours); `bolusi-history-check`
  alerts every hour until they go through.
- **The nightly archive** (`deploy/backup.sh`): the database dump, its roles, `server.env` and the
  system keys. It is kept 14 days, and the first of each month for a year. It is also made before
  every migration and after a new business is set up.

The drill (`deploy/restore.sh drill`) restores the newest archive into a scratch database and checks
it against the counts taken at backup time, then replays the history up to that minute in a scratch
server and checks it against the live database. It fails if the newest archive is over 26 hours old.
Run either by hand with `systemctl start bolusi-backup` or `systemctl start bolusi-restore-drill`.

To move to a new host, or recover from a lost one:

1. Run `setup-host.sh` on the new VPS, then `deploy.sh <ref> --build-only`.
2. Put the saved `backup.env` and passphrase in `/etc/bolusi/`.
3. Make sure the old server is off, so that no device still sends to it.
4. Run `restore.sh latest`. It brings back the database up to the last change in the bucket,
   `server.env` and the system keys. To go back to an earlier night instead, name its archive:
   `restore.sh <key>`.
5. Point DNS at the new host, then run `deploy.sh <ref>`.

Devices then send again what they had synced after that backup, by themselves
([A restored server](architecture.md#invariants)). Leave them on and online for the first hour.
What only the server knew in the lost minute is gone: a decision made with the approval PIN has to be
made again, and shows as refused to whoever made it.

## Old servisan

`import-old-repairs` loads the servisan a store kept in the system before Bolusi, once, around its first
day. They are read-only history in `old_repairs`: never in Kas, stock, reports, commission or debts, and
never sent to a customer or a device. The weekly check and the warning of fewer servisan
learn what is usual from them (how many a store took in, and at what price), and Tanya AI finds an old nota by its
number, customer or phone.

1. On a computer that can reach the old database, after the store's last day in the old system, export the
   store (`apps/server/old-repairs/export.sql` only reads, and leaves out phone passcodes):

   ```sh
   psql "<the store's old database>" -X -q -At -v ON_ERROR_STOP=1 -f apps/server/old-repairs/export.sql > store.jsonl
   ```

2. Copy it to the server, readable by the server user alone, and look at what it holds. Nothing is saved
   without `--save`. `--until` is the store's first day in Bolusi: what was entered from then on is left out.

   ```sh
   sudo install -o bolusi -m 600 store.jsonl /var/lib/bolusi/store.jsonl
   sudo /srv/bolusi/app/deploy/run.sh import-old-repairs /var/lib/bolusi/store.jsonl \
     --tenant-id <id> --store-name "..." --until 2027-01-05
   ```

3. Read the months and the empty days first: a stretch that was badly recorded becomes part of
   what is usual. Then run it again with `--save`, and delete both copies of the file, which name customers.

Saving again replaces that store's old servisan, so a later export is safe to load. `--remove` instead
of a file takes them away.

## Alerts

With `ALERT_URL` set, everything the server logs as an error is also posted there. That covers
failed requests, failed summary sweeps, and crashes. Each kind of error is sent at most
once per 10 minutes, with a count of the repeats (`apps/server/src/alerts.ts`). Failed systemd
units post their last log lines through `deploy/unit-failed.sh`; a server that keeps crashing posts
once, when systemd stops restarting it. For outages that stop the whole
machine, add a free external uptime check on `https://api.bolusi.id/v1/public/health`.
