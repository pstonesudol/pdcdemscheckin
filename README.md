# Phoenixville Democrats Check-In

A mobile-first attendance application for Phoenixville Democratic Committee monthly meetings.
An organizer opens one meeting, making it the active meeting. Visitors to the app's root URL are
sent directly to its check-in form; when nothing is active, they see a branded splash page.

## Stack

- Python 3.14 and Sanic 25.12 LTS
- SQLAlchemy 2 and Psycopg 3 for async application access and synchronous Alembic migrations
- PostgreSQL 17
- React 19, TypeScript, Vite, and TanStack Query
- `uv` for Python versions, dependencies, and `uv.lock`
- NVM with Node 24 LTS; npm and `package-lock.json` for frontend dependencies
- Docker Engine, Compose, and Buildx
- AWS App Runner and Amazon RDS deployment target

## Quick start with Docker

This is the recommended development path. Host Python, Node, and PostgreSQL are not required
because the image supplies them.

### 1. Install Docker on Ubuntu 26.04

Run as root, or prefix the commands with `sudo`:

```bash
apt-get update
apt-get install -y ca-certificates curl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
```

Create `/etc/apt/sources.list.d/docker.sources`:

```text
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: resolute
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
```

Then install Docker:

```bash
apt-get update
apt-get install -y \
  docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker --version
docker compose version
```

### 2. Configure and start the app

```bash
cd /root/Code/pdcdemscheckin
cp .env.example .env
docker compose up --build -d
docker compose ps
```

The Compose environment uses Psycopg 3:

```text
postgresql+psycopg://pdc:pdc@db:5432/pdcdemscheckin
```

Alembic migrations run automatically when the app container starts. PostgreSQL data persists in
the `postgres-data` Docker volume.

Verify the app:

```bash
curl http://127.0.0.1:8000/api/health
curl http://127.0.0.1:8000/api/v1/public/meetings/active
```

Expected responses on a fresh installation:

```json
{"status":"ok"}
{"active":false,"meeting":null}
```

Open `http://127.0.0.1:8000`. Before an organizer opens a meeting, the no-active-meeting splash
page is expected.

Useful commands:

```bash
docker compose logs -f app
docker compose restart app
docker compose down
docker compose down -v  # also deletes the local PostgreSQL volume
```

The final command is destructive and should only be used when intentionally resetting local data.

## Organizer sign-in

Organizer access uses email and password credentials. For local development, set the seeded
test account in `.env`:

```dotenv
PDC_PUBLIC_BASE_URL=http://localhost:8000
PDC_SESSION_SECRET=generate-a-long-random-value
PDC_SEED_ADMIN_EMAIL=admin@pdc.test
PDC_SEED_ADMIN_PASSWORD=demo2026
PDC_SEED_ADMIN_NAME=Test Organizer
```

Generate a session secret with:

```bash
openssl rand -hex 32
```

The seed command only creates the organizer when that email does not already exist. Restart after
configuration changes:

```bash
docker compose up -d --force-recreate app
```

On the HTTP local stack, Compose deliberately sets secure cookies off. Production must use HTTPS,
strong credentials stored as secrets, and `PDC_SECURE_COOKIES=true`.

### Provisioning additional organizers

Owners can open **Admin > Organizers** to create accounts, select an `admin` or `owner` role,
deactivate access, review recent authentication activity, and generate password setup links.
Setup links:

- contain a cryptographically random token whose SHA-256 hash is stored in the database;
- expire after 24 hours;
- are invalidated when a replacement link is generated;
- can be used only once; and
- invalidate any existing sessions when a password is set.

No email provider is configured. The owner must copy the generated setup link and send it to the
organizer through a trusted channel. Organizers can change their own password under **My
password**, which signs out their existing session. The API prevents an owner from deactivating
or demoting their own account and always requires at least one active owner.

## Native development without Docker

Use this path when editing with hot reload.

### Install and select the toolchains

Install `uv`, then let it provision Python 3.14:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
cd /root/Code/pdcdemscheckin
uv python install 3.14
uv sync --all-groups
```

Install NVM using its official installation instructions, then:

```bash
cd /root/Code/pdcdemscheckin
nvm install
nvm use
node --version  # v24.x
cd frontend
npm install
```

NVM manages the Node/npm runtime. npm remains the frontend package manager and uses
`frontend/package-lock.json`.

### Run PostgreSQL and the development servers

Start only PostgreSQL with Docker:

```bash
docker compose up -d db
```

Copy `.env.example` to `.env`, and keep its host-facing database URL:

```text
postgresql+psycopg://pdc:pdc@localhost:5432/pdcdemscheckin
```

Apply migrations and start Sanic:

```bash
uv run alembic upgrade head
uv run sanic pdcdemscheckin.app:app --dev --host 0.0.0.0 --port 8000
```

In a second terminal:

```bash
cd /root/Code/pdcdemscheckin
nvm use
cd frontend
npm run dev
```

Vite runs on port 5173 and proxies `/api` requests to Sanic on port 8000.

## Verification

Backend:

```bash
uv run ruff check .
uv run pytest
```

Frontend:

```bash
cd frontend
nvm use
npm run lint
npm run build
npm audit --omit=dev
```

Railway project definition (run at the repository root, so the blocks work in order after the frontend block's `cd frontend`):

```bash
nvm use
npm ci
npm run test:railway
```

Production container:

```bash
docker compose build --no-cache app
docker compose up -d
docker compose ps
curl --fail http://127.0.0.1:8000/api/health
```

### End-to-end tests

End-to-end specs in `frontend/tests/e2e` cover check-in on an open meeting, the landing page
organizer sign-in link, admin sign-in plus meeting creation, and the staging label and organizer
sidebar layout at desktop and narrow widths (the sticky label above the sidebar and topbar with no
overlap, the opened mobile drawer below the label, and the sidebar and topbar at the top of the
window without the label), using Playwright with Chromium.
Install the browser once per machine (needs network):

```bash
cd frontend
npx playwright install chromium
```

Local mode builds the frontend, creates a fresh temporary SQLite database, seeds a throwaway
organizer, and starts Sanic, all with no Docker or Vite server required. Credentials and the
session secret are generated per run and never committed, printed, or logged:

```bash
cd frontend
npm run test:e2e
```

The organizer password stays out of the console output and out of every file the run writes,
whether it passes or fails. The specs enter it without a Playwright call that would log the
value, sign-in errors are rebuilt without it, the sign-in form is emptied before a failure is
reported, and Playwright's page snapshot for failed tests is turned off. There is no HTML report,
trace, video or automatic screenshot, and per-test output folders are not kept, so a failed test
leaves only its console error. Each spec saves one screenshot of its final screen to
`frontend/test-results/e2e/`; these are kept after a passing run.

To target an already-running app instead (for example the Docker Compose stack), set
`E2E_BASE_URL` to a `localhost` or `127.0.0.1` address, along with `E2E_ORGANIZER_EMAIL` and
`E2E_ORGANIZER_PASSWORD` for an organizer that already exists there. Use a disposable stack for
external mode: the run refuses to start its check-in test while a meeting is already open there,
and the test meeting and attendee it creates are still left behind afterward.

```bash
E2E_BASE_URL=http://localhost:8000 \
E2E_ORGANIZER_EMAIL=admin@pdc.test \
E2E_ORGANIZER_PASSWORD=demo2026 \
npm run test:e2e
```

CI runs the same suite against a fresh Docker Compose stack in the `smoke` job, with a per-run
throwaway organizer, and uploads the four screenshots as the `smoke-screenshots` artifact for 7
days.

## Active meeting behavior

- Meetings begin in `draft`.
- Opening a meeting makes it the single active meeting.
- Opening another meeting automatically closes the previous active meeting.
- The database also enforces that at most one meeting is open.
- The root URL loads the active check-in; without one, it displays the splash page.
- Each profile can check in only once per meeting.

## Check-in rate limits

The app limits are per visitor address and meeting, not shared by everyone at a meeting. The
visitor address comes from Sanic's own proxy settings rather than the raw socket peer, because
Render terminates TLS at its edge and the app only ever sees Render's proxy as the peer:

- `PDC_TRUSTED_PROXY_HEADER` (default `X-Forwarded-For`) names the header Render appends the
  real client address to. Render's hosted runtimes set `FORWARDED_ALLOW_IPS=*` for exactly this
  purpose; see [Render's default environment
  variables](https://render.com/docs/environment-variables).
- `PDC_PROXIES_COUNT` (default `0`) tells Sanic how many hops of that header to trust. Direct
  deployments such as the native server or Docker Compose publish the app port with no reverse
  proxy in front, so the default trusts no proxy header and any client-supplied
  `X-Forwarded-For` is ignored in favor of the real socket peer. Render's `render.yaml` sets
  `PDC_PROXIES_COUNT=1` explicitly because Render terminates TLS at its edge and appends the
  real client address; Sanic then trusts only the last hop, so a visitor who sends their own
  `X-Forwarded-For` cannot choose their own address.
- When no trusted address is available, the app falls back to the raw socket peer
  (`request.client_ip`).
- The header name is a setting rather than hardcoded so a future move to Railway can point it at
  a different header.

Three separate limits apply, each a one-minute sliding window kept in an in-memory map on the
single server process the app runs as today:

- `PDC_PAGE_RATE_LIMIT` (default `600`): opening a meeting page, per address and meeting.
- `PDC_CHECKIN_RATE_LIMIT` (default `300`): looking up an email, checking in, or creating a
  profile, per address and meeting.
- `PDC_EMAIL_LOOKUP_RATE_LIMIT` (default `10`): looking up the same email, per meeting, from any
  address, so nobody can probe one person's status repeatedly.

Visitor and organizer addresses are only ever used inside SHA-256-hashed rate-limit keys; they are
never logged or stored. Expired or empty rate-limit entries are swept out of memory periodically
so the map does not grow without bound. Organizer sign-in (`PDC_LOGIN_RATE_LIMIT`,
`PDC_LOGIN_RATE_WINDOW_SECONDS`) uses the same corrected address, keyed together with the email.

## Deployment

`.railway/railway.ts` describes the Railway project for staging and production. It holds no
variables or secrets and has created nothing yet; Render remains the live target until the
switch.

Render is the primary production target. The checked-in `render.yaml` Blueprint creates:

- a Starter Docker web service in Virginia;
- a private Basic-256MB PostgreSQL 17 database;
- a generated session-signing secret;
- a database migration pre-deploy command;
- a one-time organizer seed hook;
- readiness checks at `/api/ready`; and
- deployment from `main` only after GitHub CI passes.

### First deployment

1. In Render, choose **New > Blueprint** and connect this repository.
2. During the initial Blueprint form, provide a real organizer email, a unique password of at
   least 12 characters, and the organizer's display name for the three `PDC_SEED_ADMIN_*`
   variables.
3. Apply the Blueprint and wait for the database, migration, initial seed, and web service to
   complete.
4. Verify `/api/ready`, sign in at `/admin`, and confirm a test meeting and QR code.
5. Remove `PDC_SEED_ADMIN_EMAIL` and `PDC_SEED_ADMIN_PASSWORD` from the Render service after the
   organizer exists. The seed is idempotent, but production credentials should not remain in the
   runtime environment.
6. In Wix DNS, point the `checkins` CNAME to the hostname Render supplies and verify the custom
   domain in Render.

The Render target URL is `https://pdcdemscheckin.onrender.com`. Wix should link its **Check In**
menu item to that URL; the app intentionally prevents iframe embedding.

Production and staging settings are validated at startup. Staging and production refuse to run
with SQLite, HTTP, an insecure cookie, a short or default session secret, or incomplete or weak
seed credentials. An unrecognized `PDC_ENVIRONMENT` value is also rejected at startup. Render's
`postgresql://` connection string is automatically normalized to the Psycopg 3 SQLAlchemy driver.

### Staging

One image serves both staging and production. A staging service sets:

- `PDC_ENVIRONMENT=staging`
- an HTTPS `PDC_PUBLIC_BASE_URL`
- `PDC_SECURE_COOKIES=true`
- a unique `PDC_SESSION_SECRET` of at least 32 characters
- a PostgreSQL `PDC_DATABASE_URL`
- `PDC_TRUSTED_PROXY_HEADER=X-Forwarded-For`
- `PDC_PROXIES_COUNT=1` behind one Railway proxy hop

The frontend reads `/api/v1/public/config` at runtime, so the Staging label appears only when the
server reports the staging environment; no environment flag is baked into the build. Staging and
development responses send `X-Robots-Tag: noindex, nofollow`, while production responses leave the
site indexable. Staging and production both send HSTS, and staging password setup links use the
configured HTTPS base URL. Password setup tokens are redacted from application logs; the Railway
edge log can still see the request path.

The GitHub Actions workflow runs backend lint and tests, frontend lint and build checks, the
container build, and the smoke suite against a fresh Docker Compose stack. Render waits for those
checks before deploying.

AWS App Runner remains an alternative target. See [infra/README.md](infra/README.md) for the older
AWS architecture notes.

### Forwarding the old address

`PDC_FORWARD_TO_BASE_URL` puts the Render app into a forward-only mode. It is off by default, and
an empty value changes nothing. A non-empty value must start with `http://` or `https://` in every
environment, must use HTTPS outside development, and must differ from `PDC_PUBLIC_BASE_URL` in
every environment. When set, every path except `/api/health` and `/api/ready` answers `307` to the
same path on the new address, and nothing is saved on Render while the mode is on.

Before turning this setting on, make sure the new address's DNS already points away from Render.
`checkins.phoenixvilledems.org` is also listed as a Render domain in `render.yaml`; forwarding to
it while it still resolves to Render would redirect the app to itself in an endless loop, and
startup validation cannot catch that because it only compares configured URLs, not DNS.

## GitHub

The configured remote is:

```text
git@github.com:patricksudol/pdcdemscheckin.git
```

After authenticating the machine with GitHub:

```bash
git branch -M main
git push -u origin main
```
