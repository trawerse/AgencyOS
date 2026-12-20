# Deploying Trawerse ERP

One Linux server runs the whole stack with Docker Compose. GitHub Actions tests every change, builds the
images, pushes them to GitHub Container Registry (GHCR) and deploys them over SSH. Caddy serves HTTPS with
automatic Let's Encrypt certificates.

```
 browser ──HTTPS──▶ Caddy ──/api, /admin, /static──▶ Django (gunicorn) ──▶ PostgreSQL
                         └──everything else────────▶ Next.js             ──▶ Redis ◀── Celery worker + beat
```

Only Caddy publishes ports (80 and 443). The database, Redis, the API and the web app are reachable only on
the private Docker network.

## What the pipeline does

| When | Workflow | What happens |
|---|---|---|
| Pull request, or push to any branch except `main` | `CI` | Backend: lint (ruff), migration check, all tests on PostgreSQL, production settings check, dependency audit. Frontend: type check, lint, production build, dependency audit. Docker: builds both images, starts the whole stack, signs in through it. |
| Push to `main` | `Release` | Runs all of CI, then pushes `backend` and `frontend` images tagged `sha-<commit>` and `latest`, then deploys `sha-<commit>` to production. |
| Push a tag `v1.2.3` | `Release` | Same build, with images also tagged `1.2.3`. Does not deploy. |
| *Run workflow* on `Release`, with an image tag | `Release` | Redeploys that existing image without building: the rollback path. |

Dependabot opens weekly pull requests for Python, npm, Docker base images and GitHub Actions; CI checks each.

Protect `main` in **Settings → Branches**: require the `CI` checks to pass and a pull request before merging.

## One-time server setup

Any Linux server with Docker Engine 24+ and the Compose plugin (2.24+). 2 CPU / 4 GB RAM is enough to start.

Server already running other sites behind its own Nginx (ports 80/443 taken)? Follow
[`HETZNER.md`](HETZNER.md) instead: same pipeline, Nginx + Certbot in place of Caddy.

1. **DNS:** point the domain (for example `app.example.com`) at the server. Open ports 80 and 443; keep 22 for SSH.
2. **Deploy user** with Docker access and an SSH key that GitHub Actions will use:
   ```bash
   sudo adduser --disabled-password deploy && sudo usermod -aG docker deploy
   sudo mkdir -p /opt/fyndbiz && sudo chown deploy: /opt/fyndbiz
   # on your machine: ssh-keygen -t ed25519 -f fyndbiz-deploy -N ""
   # then put fyndbiz-deploy.pub into /home/deploy/.ssh/authorized_keys on the server
   ```
3. **Settings and secrets**, once, on the server. Copy `.env.example` and `deploy/init-env.sh` into
   `/opt/fyndbiz` (the first deploy copies them too), then:
   ```bash
   cd /opt/fyndbiz && ./deploy/init-env.sh app.example.com
   nano .env    # set ACME_EMAIL, and email/SMTP, Razorpay, Sentry as needed
   ```
   `init-env.sh` writes random `DJANGO_SECRET_KEY`, `FIELD_ENCRYPTION_KEY` and `POSTGRES_PASSWORD`, and
   refuses to overwrite an existing `.env`. **Store a copy of `.env` in your password manager.** Losing
   `FIELD_ENCRYPTION_KEY` makes every enrolled authenticator unusable; losing `POSTGRES_PASSWORD` locks you
   out of the database volume.
4. **GitHub:** in **Settings → Environments**, create `production` (add yourself as a required reviewer if
   every deploy should wait for approval) and add:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `DEPLOY_ENABLED` | `true` |
   | Variable | `DEPLOY_PATH` | `/opt/fyndbiz` |
   | Variable | `APP_URL` | `https://app.example.com` |
   | Secret | `DEPLOY_HOST` | the server's hostname or IP |
   | Secret | `DEPLOY_USER` | `deploy` |
   | Secret | `DEPLOY_SSH_KEY` | contents of the private key `fyndbiz-deploy` |
   | Secret | `DEPLOY_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <server>` |

   Until `DEPLOY_ENABLED` is `true`, pushes to `main` build and publish images but skip the deploy.
5. **First deploy:** push to `main` (or *Run workflow* on `Release`). Then create the first administrator:
   ```bash
   cd /opt/fyndbiz
   docker compose -f docker-compose.yml -f deploy/compose.prod.yml exec backend python manage.py createsuperuser
   ```
   Do not run `seed_demo` on production: it creates demo accounts with a published password.
6. **Nightly backups** (as the deploy user, `crontab -e`):
   ```
   15 2 * * * cd /opt/fyndbiz && ./deploy/backup.sh nightly >> backups/backup.log 2>&1
   ```
   Then copy `/opt/fyndbiz/backups` off the server (object storage, another machine). A backup on the same
   disk does not survive losing the disk.

## Everyday operations

All commands run in `/opt/fyndbiz`. Shorthand: `alias dc='docker compose -f docker-compose.yml -f deploy/compose.prod.yml'`.

| Task | Command |
|---|---|
| Status | `dc ps` |
| Logs | `dc logs -f backend` (or `frontend`, `worker`, `beat`, `caddy`) |
| Health | `curl https://app.example.com/api/health/ready` |
| Deploy a specific build | `./deploy/deploy.sh sha-1a2b3c4` |
| Roll back | `./deploy/deploy.sh <previous tag>`, or **Actions → Release → Run workflow** with that tag. Tags are listed under the repository's **Packages**. A rollback does not undo database migrations: restore the pre-deploy backup if the new version changed the schema. |
| Back up now | `./deploy/backup.sh manual` |
| Restore | `./deploy/restore.sh backups/db-….sql.gz [backups/media-….tar.gz]` (asks for confirmation, backs up first) |
| Django shell | `dc exec backend python manage.py shell` |
| Change a setting | edit `.env`, then `./deploy/deploy.sh` |

Every deploy takes a `pre-deploy` backup before migrations run, and only reports success once all services are
healthy.

## Settings worth knowing

All of them live in `.env` (template: `.env.example`).

- `WEB_CONCURRENCY` (API processes, default 3) and `CELERY_CONCURRENCY` (default 2): raise them on bigger servers.
- `SECURE_HSTS_SECONDS=31536000`: makes browsers insist on HTTPS for a year, for this host and all its
  subdomains. Enable it once every subdomain of the domain serves HTTPS.
- `TRUSTED_PROXY_COUNT`: proxies in front of Django that add to `X-Forwarded-For` (default 1: Caddy). If
  you put a load balancer or CDN in front of Caddy, make it 2, or rate limits and audit logs see the wrong IP.
  Caddy also needs that proxy listed under `trusted_proxies`.
- Email goes to the container log until `EMAIL_BACKEND` and the SMTP settings are set.

## Upgrading an existing Docker install to this layout

Earlier versions ran migrations inside the API container, ran as root, and set secrets on the command line.

1. Put the secrets you used before into `.env` (same `DJANGO_SECRET_KEY` and `FIELD_ENCRYPTION_KEY`).
   `POSTGRES_PASSWORD` must be the password the database volume was created with: `postgres` for earlier installs.
2. The containers now run as an unprivileged user (uid 10001). Give it the existing uploads volume once:
   `docker compose run --rm --user root backend chown -R 10001 /data/media`
