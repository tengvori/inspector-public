# Setup and configuration

## Build and test

```bash
npm ci
npm test            # tsc -b of all packages, then node --test over packages/*/dist/test
```

For the browser tests, install Playwright's browsers once:

```bash
npx playwright install chromium firefox webkit
```

## Run the control plane

```bash
WORKER=inprocess INSPECTOR_DATA=./data PORT=8750 node packages/control/dist/server.js
```

| Variable | Default | Meaning |
|---|---|---|
| `INSPECTOR_DATA` | `data` | Database, evidence, documents and the deletion ledger |
| `PORT` | `8750` | HTTP port of the web application |
| `INSPECTOR_BASE_URL` | `http://127.0.0.1:8750` | Public address used in links and mail |
| `WORKER` | (separate worker) | `inprocess` runs the browser worker inside the server process (development) |
| `INSPECTOR_SPOOL` | — | Spool directory for the isolated document parser |
| `INSPECTOR_TARGET_POLICY` | `approved` | `open` allows signed-in checks on any target (development only) |
| `INSPECTOR_ALLOW_LOOPBACK` | — | Allow `http://127.0.0.1` targets (fixtures) |
| `INSPECTOR_LEDGER_MIRROR` | — | Second copy of the deletion ledger on a separate volume |
| `INSPECTOR_MAIL_FROM`, `INSPECTOR_MAIL_URL_FILE` | — | SMTP sender and the file holding the SMTP URL. Without them no mail is sent and new accounts are verified at once (development). |
| `CREDENTIALS_DIRECTORY` | — | systemd credentials (vault key, provider keys). Without them, AI, OAuth and payments stay off. |

## Production notes

**Design:** the production service runs the control plane as an unprivileged system user, with the browser worker and the document parser in separate containers behind an egress broker that allows only approved origins.

**Not included in this repository:** the deployment scripts for the production servers (see `REDACTIONS.md`). The worker image is defined in `deploy/worker/Dockerfile`.

## Retention preflight

Before a release, check what the new build's retention would remove, read-only:

```bash
node packages/control/dist/retention-dryrun.js <dataDir> [spoolDir] [--at=2027-01-01T00:00:00Z]
```
