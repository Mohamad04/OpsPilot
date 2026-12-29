# Phase 4E application readiness — 2026-11-02

## Latest status: approved readiness startup passed

After the approved [fresh V13 schema initialisation](phase-4e-database-initialization-2026-11-02.md),
the separately approved backend/frontend startup passed. Backend health is 200/UP,
Vite returns 200 and protected unauthenticated API requests return 401. The later
approved [local-user provisioning](phase-4e-local-user-provisioning-2026-11-02.md)
created three ACTIVE users. Subsequent approved [Alpha/Beta setup](phase-4e-e2e-organisations-memberships-2026-11-02.md)
created two organisations, four memberships and two required membership audit
receipts. Monitoring/incident tables remain empty.
Both processes were left running with monitoring
disabled for the backend process. See the [startup evidence and process details](phase-4e-readiness-startup-2026-11-02.md).
One Windows command-quoting correction was needed in the launcher; its database
and security guards remain intact. No monitoring or incident fixture provisioning occurred.

## Pre-start diagnosis (historical)

The frontend and backend are stopped. There is no matching OpsPilot Java/Vite
process and no listener on 8080 or 5173. This is not a port conflict. Read-only
HTTP checks fail for both services; Keycloak discovery returns 200 with the
expected issuer and S256 support. PostgreSQL port 5432 accepts host TCP connections.

The current checkout is local `main` at `d01b4f7`. Backend/frontend implementation
matches the audited feature branch. Preserve the pre-existing uncommitted
`AGENTS.md` edit; no branch change is needed.

| Prerequisite | Observed result |
| --- | --- |
| Frontend configuration | `.env` present; API localhost:8080, Keycloak localhost:8082, realm `opspilot`, client `opspilot-frontend`. No development/local overrides found. |
| Frontend tooling | Node 24.19.0; existing local Vite dependency present. `dev` runs Vite; no custom port or auto-open setting in Vite config. |
| Backend configuration | `application.properties` requires DB_URL/DB_USERNAME/DB_PASSWORD. They are absent from this shell; `backend/.env` contains only FRONTEND_URL. Spring Boot does not automatically load this dotenv file. |
| Infrastructure credentials | Existing ignored `infrastructure/.env` has the PostgreSQL settings and matches the running container configuration. No values printed. |
| Java/Maven | Java 21.0.12. `mvnw.cmd -v` fails before Maven with `Cannot index into a null array`. Cached Maven 3.9.16 `-v` succeeds. |
| PostgreSQL container | `opspilot-postgres-1`, PostgreSQL 18.4, running/healthy; existing named volume `opspilot_postgres_data`. |
| Keycloak container | Keycloak 26.7.1, running with `start-dev --import-realm`; existing `opspilot_keycloak_data` and read-only import mount. No restart or reimport performed. |
| Docker context | `desktop-linux`; subsequent recovery checks confirmed `default` reaches the same engine. Relevant volumes were created 2026-11-01 at 19:28:34 UTC. No preserved OpsPilot volume or compatible project-local backup was found within the inspected scope; external backups remain unverified. |

No service startup was attempted. Missing DB variables are a startup prerequisite,
not evidence of the cause of an earlier process shutdown. No historical crash
cause is established by these checks.

## Original database gate and its resolution

Before the approved initialisation, an explicit PostgreSQL **READ ONLY** transaction found:

- Current database `opspilot`, schema `public`, ordinary search path.
- **Zero non-system tables**; no `flyway_schema_history` in any user schema.
- The other non-template database, `postgres`, also has no application tables.
- A TCP-authenticated read using the running PostgreSQL settings succeeds.

The database was therefore empty at that check. Earlier reports of successful V1–V13
describe another historical state; they do not establish the current volume's
contents. This inspection does not establish when or why data changed, or whether
the previous development dataset survives elsewhere. No restore, migration,
repair, seed, SQL insertion or record deletion was performed.

Normal startup at that point would have run all thirteen migrations. JPA's
validation setting would not have prevented Flyway writes. The later explicitly
approved Flyway-only operation resolved this gate without starting the backend.

The current target has independently verified successful V1–V13 history and
matching source checksums. Historical records were not restored. No volume was
reset or replaced. Service startup was subsequently approved and verified without
applying further migrations.

## Automatic effects of startup

`HealthCheckScheduler` is enabled by default. After an initial 10-second delay,
it checks enabled HTTP services, with a 60-second delay between completed rounds.
`HealthCheckStore.record` persists observations and invokes alert evaluation and
incident correlation. Normal startup can therefore change monitoring, alert and
incident history without a user clicking anything.

The proposed readiness run uses the existing `MONITORING_ENABLED=false` capability
and an explicit matching application argument **for this process only**. It does
not disable services in the database, alter their rules, or change security.
JWT issuer/audience validation, backend membership checks, TLS and SSRF controls
remain in place. No additional startup seeders/runners or data/import SQL were
found in `backend/src/main`.

When V1–V13 match, Flyway validation/migration checks still run and can take
database locks; no pending migration should execute. JPA validates the schema.
The Maven launch compiles current source and writes local build output. It does
not run the test suite. The full start path remains unexecuted.

Starting Vite serves code and may write local dependency/cache files; it does
not itself provision an application user. **Do not open/reload an authenticated
OpsPilot page**: frontend bootstrap automatically calls `POST /api/me/provision`.
Existing open application tabs could also reconnect/reload when Vite becomes
available. Use HTTP-only availability checks and isolated callback interception
until provisioning is separately authorised.

## Prepared commands — startup approval still required

Run from the repository root in PowerShell. The repository-local Node helper
loads credentials into child-process environment variables without printing them
or placing them in command-line arguments. Its cached Maven path is specific to
this workstation and was verified with `-v`.

Read-only preflight, safe to repeat:

```powershell
Set-Location C:\projects\OpsPilot
node .\tools\start-backend-readiness.mjs --check
```

It now **passes** after the approved schema initialisation. It requires local
`main`, matching live container settings and exactly successful
V1–V13 with matching filenames/checksums. It never repairs or migrates the database
in check mode. Docker access must be available in the calling terminal.

Only after the database gate is resolved and startup is explicitly approved:

```powershell
# Terminal 1: the same database guards run again before Maven can launch.
Set-Location C:\projects\OpsPilot
node .\tools\start-backend-readiness.mjs --start
```

The helper runs cached Maven offline with `spring-boot:run`, binds the API to
127.0.0.1:8080, disables the monitoring scheduler for this process, pins Flyway
target 13, keeps Flyway clean disabled, keeps JPA validation and disables basic
SQL initialisation. It does not start or alter Docker containers. The database
gate passes, and the separately approved `--start` run completed readiness. A future failed gate is not
permission to remove the guard or enable migrations.

After the backend is ready, and with separate startup approval covering Vite:

```powershell
# Terminal 2: no reinstall or environment-file overwrite needed.
Set-Location C:\projects\OpsPilot\frontend
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Strict-port mode refuses a conflict rather than silently selecting another port.
No container restart/recreation or `docker compose down` command is needed.

## Post-approval verification

1. HTTP GET backend `/actuator/health`, frontend `/`, and Keycloak OIDC discovery.
   Fetch frontend HTML without executing application JavaScript.
2. Repeat the helper's read-only `--check` and PostgreSQL history check: still V13,
   no failed/additional migration. Confirm effective monitoring is disabled from
   the launched command/configuration without dumping process environment secrets.
3. Obtain a dedicated identity token through isolated PKCE authentication, blocking
   callback redirects before the frontend. Call **GET** `/api/organisations` only.
   Do not use the normal E2E workflow helper, which provisions automatically.
4. Inspect authorised responses for `currentUserId` and `currentUserRole`. Those
   fields are present in the committed DTO. If the identity is not provisioned,
   record the scoped API error; do not call `/api/me/provision`. If its list is
   empty, no organisation response row exists to verify those fields at runtime.

## Evidence and limitations

- `node --check tools/start-backend-readiness.mjs`: passed.
- Original read-only preflight: refused missing Flyway history as designed;
  after the approved operation, `--check` exits 0 with all V1–V13 checksums matching.
- `mvnw.cmd -v`: failed before Maven; cached Maven `-v`: passed.
- The original preflight used inspection only. The later approved startup compiled
  the current backend and verified live HTTP readiness; see the linked startup
  report. No authenticated organisation check, provisioning or browser acceptance ran.
- Existing Keycloak realm, SMTP, verified identities, volumes, credentials,
  E2E UUID values and write/capture flags were not changed.

Backend/frontend readiness, three dedicated local users and the separately
approved Alpha/Beta memberships are verified. The next approval boundary is
monitoring-driven incident fixture setup. Authenticated frontend bootstrap
invokes provisioning; keep that side effect in scope when choosing browser checks.
