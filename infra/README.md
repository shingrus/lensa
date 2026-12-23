# Lensa on a server

One Ubuntu 24.04 x86-64 VM behind Cloudflare: Postgres with PostGIS, nginx, and the Lensa binary
from the GitHub release `server`. Two instances (`lensa@8080`, `lensa@8081`) take turns, so an
update has no gap.

## First install

Take a VM with **2 GB of RAM** or more: loading London peaks at about 560 MB for the loading process
alone, plus Postgres.

1. Publish a build (see Release below), or do it later: the server picks it up by itself.
2. On the VM:

   ```sh
   git clone https://github.com/shingrus/lensa.git
   cd lensa/infra && sudo ./init-lensa.sh
   ```

3. Do what the "To do" list at the end says (settings, certificate, Cloudflare), then run the script
   again. It is safe to run it any number of times, and it never overwrites the env file.

If you publish the first build later, run `init-lensa.sh` again after it is installed: that is what
loads London.

Until the settings and the certificate are complete, the site is off and nginx answers nobody.

## Cloudflare

- DNS: a record for your domain pointing at the VM, **proxied** (orange cloud). nginx drops every
  connection that does not come from Cloudflare.
- SSL/TLS mode: **Full (strict)**.
- Certificate: SSL/TLS > Origin Server > Create Certificate. Save it as `/etc/lensa/tls/origin.pem`
  and the key as `/etc/lensa/tls/origin.key`. Note the expiry date: nothing renews it, and the script
  only warns when you run it.
- Caching > Configuration > Browser Cache TTL: **Respect Existing Headers**. Otherwise Cloudflare may
  raise the browser cache time over the server's.

## Settings

`/etc/lensa/lensa.env` (see `lensa.env.example`). One `NAME=value` per line.

| Name | Meaning |
| --- | --- |
| `GITHUB_REPO` | Whose release `server` is installed |
| `DOMAIN` | Host name of the site. The server's `PUBLIC_URL` is `https://DOMAIN` |
| `SMTP_URL` | `smtp://user:password@host:587`. STARTTLS only: with port 465 the server does not start and the site stays off. Percent-encode special characters. Empty: the site and the map run, but sign-in is off |
| `MAIL_FROM` | Sender, e.g. `Lensa <login@example.com>`. Needed only with `SMTP_URL` |
| `APPLE_APP_ID` | For iOS Universal Links |
| `POIS_PER_TILE` | Places shown per map tile |
| `HC_PING_URL` | Optional healthchecks.io ping URL for the updater (not for ntfy) |
| `NTFY_URL` | Optional ntfy.sh topic URL for pushes to your phone; must start with `https://`. The topic name is a secret |

After a change, run `init-lensa.sh` again: it restarts the live instance and rechecks the site.

You can leave `SMTP_URL` empty. The site and the map then run, and only sign-in is off. Builds
published before this was added refuse to start without `SMTP_URL`, so publish a new build before
you rely on it.

With `NTFY_URL` set, you get a push when a new version goes live and when one fails its check and is
not installed. Nothing is sent for runs that change nothing, or when Postgres, nginx or something else
on the server stops an update. The env file is never overwritten, so on an installed VM add the
`NTFY_URL` line yourself, then `git pull` and run `init-lensa.sh` once to get the new updater.

## Release

- Push a tag `server-*` (e.g. `server-2026-12-22`) on a commit of `master`, or
- GitHub > Actions > "Publish server binary" > Run workflow, on `master`.

The workflow tests, builds and uploads to the release `server`. The VM installs it within 2 minutes.

**Rollback:** push a new `server-*` tag on an older `master` commit. The tag runs the workflow file of
that commit, so the commit must be the one that renamed the branch to `master` or a later one: earlier
commits look for `main` and do not publish. This does **not** undo database migrations.

**Migrations** run when the new instance starts, while the old one still serves. So every migration
must work with both the old and the new build (add first, remove in a later release). A migration that
locks a table for long blocks the live site.

## The updater

`lensa-update` runs every 2 minutes. It starts a new build on the idle port, waits up to 5 minutes
for `/health` to report its version, then switches nginx. It does nothing while `DOMAIN` is empty or
`SMTP_URL` uses port 465, and it does not judge a build while Postgres is down.

A build that fails is remembered and not tried again. The live instance keeps running. If the cause
was a setting or the server, not the build, clear the mark (running `init-lensa.sh` does it too):

```sh
sudo rm /var/lib/lensa/state/bad.sha256
sudo systemctl start lensa-update.service
```

`git pull` on the VM and run `init-lensa.sh` again to update the scripts, units and nginx files.

## Places

The first install loads Greater London, but only while there are no places at all. If that load
failed and someone has already imported places from the map, run `lensa-seed` by hand. To load again, or to get fresh OpenStreetMap data:

```sh
sudo /opt/lensa/bin/lensa-seed                     # from the saved file
sudo /opt/lensa/bin/lensa-seed -london -refresh    # download the latest (about 125 MB)
```

To add another area, give its centre and a radius in metres. This asks the public Overpass server, which is
often busy, so try again later if it fails. Places already loaded stay. Munich was loaded like this:

```sh
sudo /opt/lensa/bin/lensa-seed -lat 48.1372 -lon 11.5755 -radius 5000
```

## Logs

```sh
journalctl -u 'lensa@*' -u lensa-update -u lensa-cf-ips
sudo tail -f /var/log/nginx/lensa.access.log
```

The access log has no query strings and no referrers, because they carry player locations and sign-in
tokens. For the same reason nginx writes **nothing** for this site to its error log: it prints whole
request lines and cannot be reformatted. Look at `upstream=address,status,time` in the access log
instead. Do not lower the error log level on a server with real users.

## Not covered

- **There are no database backups yet.** A nightly backup to Cloudflare R2 is planned.
- Alerts, apart from the optional updater ping and pushes (nothing checks the site from outside).
- Renewal of the Cloudflare Origin certificate.
- Ubuntu upgrades and reboots.
- A second VM or failover.

## Test

`bash infra/test/updater-test.sh` tests the updater on Linux, without root or network.
