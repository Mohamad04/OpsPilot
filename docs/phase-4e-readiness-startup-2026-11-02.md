# Phase 4E: approved backend and frontend readiness startup

On 2026-11-02, the approved local backend/frontend startup and non-mutating
readiness checks passed. Both development processes were left running at the end
of the check. This is application availability evidence, not authenticated browser
acceptance or fixture preparation.

## Pre-start checks and scope

- Local `main`, `d01b4f7`; pre-existing `AGENTS.md` and documentation work preserved.
- Ports 8080 and 5173 free; no matching application processes before startup.
- PostgreSQL 18.4, local `opspilot`, container `opspilot-postgres-1`, volume
  `opspilot_postgres_data`; container still healthy and unchanged.
- Existing Keycloak container/volume running; OIDC discovery HTTP 200.
- The guarded `--check` passed: exactly successful V1–V13 and matching source
  checksums. All twelve application tables had zero rows.
- The only scheduled application task in source is the conditional HTTP health
  scheduler. No additional startup seeders/runners were found. Basic SQL
  initialisation is disabled by the readiness launch arguments.

No container lifecycle command, migration, fixture operation, provisioning request,
authenticated app page or browser E2E workflow was run.

## Windows launcher correction

The first approved launch passed the database gate but exited before Maven/Spring
Boot started because Windows re-escaped the launcher's prequoted `cmd.exe` command.
The failure was reproduced without application startup using Maven `-v`:

| Invocation setting | Result |
| --- | --- |
| Default `windowsVerbatimArguments=false` | Exit 1, Windows command syntax error; Maven did not start. |
| `windowsVerbatimArguments=true` | Exit 0, Maven 3.9.16 version printed. |

One line in `tools/start-backend-readiness.mjs` now sets
`windowsVerbatimArguments: true` for its already quoted static command. Database
guards, credential transport, startup arguments and security settings were not
changed. No credential is interpolated into that command string.

The corrected launch passed. This was a launcher quoting fix, not a database or
application failure. No repair, baseline, schema reinitialisation or migration
retry was needed.

## Running processes and actual commands

| Service | Command | Verified application PID | Binding |
| --- | --- | ---: | --- |
| Backend | `node tools/start-backend-readiness.mjs --start` | 37312 (`java.exe`) | 127.0.0.1:8080 |
| Frontend | `npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort` | 44136 (`node.exe`) | 127.0.0.1:5173 |

Commands are hosted by native execution sessions with a sanitising output wrapper;
backend session 66891 and frontend session 91312 were still active at verification.
Their runner PIDs were 29980 and 51680 respectively. These are development
processes, not installed services or guaranteed permanent hosting. Recheck PIDs
and command identity before any later process management; Windows can reuse PIDs.

Spring Boot emitted its successful startup and Tomcat-8080 markers. JPA's entity
manager factory initialised under `ddl-auto=validate`. Flyway validated thirteen
migrations, found current V13 and reported no migration necessary. Vite emitted
its ready marker. No unexpected application error or warning markers were found
in the observed startup streams after the quoting correction.

Only allowlisted startup markers and fixed error classifications were retained
under ignored `frontend/test-results/readiness-runtime/`. Raw stdout/stderr, bearer
tokens, credentials, HTTP bodies and browser state were not saved. These summaries
do not constitute an exhaustive logging/observability audit.

## Readiness results

| Read-only request/check | Actual result |
| --- | --- |
| `http://127.0.0.1:8080/actuator/health` | HTTP 200, `status=UP`. |
| Unauthenticated `GET /api/organisations` | HTTP 401. |
| Unauthenticated scoped incident-list GET | HTTP 401. |
| `http://127.0.0.1:5173/` | HTTP 200; real Vite client and React mount element present in returned HTML. |
| `http://localhost:5173/` | HTTP 200; use this origin for the configured Keycloak frontend redirect. |
| `http://localhost:8082/realms/opspilot/.well-known/openid-configuration` | HTTP 200, expected issuer, S256 advertised. |
| `node tools/start-backend-readiness.mjs --check` after startup | Exit 0; thirteen successful migrations and matching source checksums. This check starts no additional process. |
| Application-table counts after startup | Zero in all twelve tables, including users, organisations, memberships, monitoring and incident/audit records. |

Frontend checks fetched HTML only; they did not execute application JavaScript.
Successful React rendering, authenticated workflows, six-width responsive checks
and screenshots are still unverified by this run.

## Monitoring and data preservation

Read-only inspection of the live backend command line confirmed:

- `--opspilot.monitoring.enabled=false`;
- `--spring.flyway.target=13` and `--spring.flyway.clean-disabled=true`;
- `--spring.jpa.hibernate.ddl-auto=validate`;
- `--spring.sql.init.mode=never`.

The command-line monitoring override and the source scheduler's
`@ConditionalOnProperty(... havingValue="true")` keep that scheduled task disabled
for this process. This is configuration/source evidence; no additional Actuator
diagnostic endpoint or runtime agent was enabled to inspect beans. Stored service
settings were not changed. JWT issuer/audience validation and backend membership
authorisation remain enabled; the unauthenticated API checks confirm rejection.

Hashes confirmed that local environment files, Compose configuration, Keycloak
import file and the existing `AGENTS.md` modification were unchanged. The only
launcher change was the documented Windows quoting correction. Keycloak container
ID, start timestamp and persistent mounts remained the same. No Keycloak/SMTP
administrative operation occurred. E2E write/demo/screenshot flags remain disabled.

No new application records or other unexpected startup database effects were
observed. PostgreSQL/Keycloak were not restarted or recreated. Historical data was
not restored by this startup.

## Verification limits and next boundary

Node syntax, Maven `-v` quoting reproduction, actual service startup, HTTP checks,
live process flags, READ ONLY SQL and documentation checks were used. Full backend
and frontend regression suites were not rerun for this launcher-only correction.
No test containers or application records were created for verification.

At the end of this startup check, local users did not exist. Subsequent, separately
approved [controlled provisioning](phase-4e-local-user-provisioning-2026-11-02.md)
created only the three dedicated ACTIVE users and verified idempotency. Normal
frontend bootstrap invokes provisioning automatically. Organisation, membership
and monitoring-driven fixture creation still require their own approved operation
list. No fixture UUIDs were fabricated or populated.

No commit, push, merge, branch switch, fixture provisioning or Phase 4F work occurred.
