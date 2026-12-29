# Phase 4E: approved fresh development schema initialisation

On 2026-11-02, the explicitly approved Option C operation applied V1–V13 to the
verified empty development database. This recreated the schema; it did not recover
historical application records. Backend/frontend startup was not approved or
performed during that initialisation task. Phase 4E acceptance remains incomplete.

That statement records the boundary at the end of the initialisation task.
Subsequent, separately approved [readiness startup](phase-4e-readiness-startup-2026-11-02.md)
passed without further migration or application records. Provisioning and browser
acceptance remain pending.

## Target and checks before writing

| Item | Verified value |
| --- | --- |
| Git checkout | Local `main`, `d01b4f7`; existing uncommitted work preserved. |
| Database endpoint | `jdbc:postgresql://127.0.0.1:5432/opspilot` |
| Container | `opspilot-postgres-1`, PostgreSQL 18.4, running/healthy. |
| Volume | `opspilot_postgres_data`, created 2026-11-01 19:28:34 UTC. |
| Mount/data directory | `/var/lib/postgresql`; active cluster `/var/lib/postgresql/18/docker`. |
| Empty-target guard | READ ONLY checks found no user relations, routines, large objects, Flyway history or other database clients. |
| Application writers | No matching backend/frontend processes or 8080/5173 listeners. |
| Migrations | Exactly the thirteen current repository SQL files, V1 through V13. |
| Tooling | Java 21.0.12; Flyway core/PostgreSQL module 12.4.0 and JDBC driver 42.7.11. |

Dependency versions matched the repository's Spring Boot 4.1.0 dependency
management. The libraries extracted from the existing packaged backend matched
the cached Maven artifacts by SHA-256. No dependency was installed or upgraded.
The direct JDBC check compared the database cluster identifier with the confirmed
container, rather than relying only on a port number.

The preceding read-only recovery investigation found no preserved OpsPilot volume
or compatible backup in its inspected scope. Both local Docker contexts reach the
same engine. This does not rule out external backups or machine snapshots.
The approved standalone Flyway-only procedure from that investigation was used;
the guarded backend readiness launcher was not modified or bypassed to start an app.

## Execution

The temporary initializer was compiled and its READ ONLY preflight passed before
the single migration invocation. It used the actual filesystem migration source
at `backend/src/main/resources/db/migration`, public schema and target 13, with:

- `baselineOnMigrate(false)`;
- `cleanDisabled(true)`;
- `createSchemas(false)` and migration-name validation enabled.

It then called Flyway `migrate`, `validate` and `info` directly. No Spring Boot
application context, monitoring scheduler, application HTTP endpoint, fixture
seeder, Docker lifecycle command, clean, repair, baseline or automatic retry ran.
Java credentials were supplied only through child-process environment variables.

| Version | Source checksum | Result |
| --- | ---: | --- |
| V1 | 587324268 | Successful |
| V2 | 1742556694 | Successful |
| V3 | 2013927457 | Successful |
| V4 | -2083249274 | Successful |
| V5 | -2040716053 | Successful |
| V6 | -1643966319 | Successful |
| V7 | -1014457769 | Successful |
| V8 | 222089574 | Successful |
| V9 | -2094691384 | Successful |
| V10 | -2033017215 | Successful |
| V11 | 10691356 | Successful |
| V12 | 2017638518 | Successful |
| V13 | 1294387464 | Successful |

Flyway applied all thirteen in order and exited successfully. Native validation
passed; `info` reported current V13, 13 applied and zero pending migrations.
There were no migration errors, repairs or retries. Precompiling the standalone
Java runner was an execution detail; the reviewed Flyway-only approach was unchanged.

## Post-migration verification

Explicit READ ONLY SQL metadata checks verified:

- All **12 expected application tables** exist, plus Flyway history.
- All **64 explicitly named constraints** remaining after the migration sequence
  exist. No public-schema constraint is unvalidated. Catalog totals include 26
  foreign keys, 46 check constraints, 11 unique constraints and 13 primary keys
  including Flyway's; PostgreSQL 18 also reports NOT NULL constraints separately.
- All **20 source-declared indexes** exist; none is invalid. Required unique
  indexes are unique.
- All **7 source-declared triggers** exist and are enabled as declared, including
  the required ALWAYS audit/validation triggers.
- Incident version/service/assignee columns and event lifecycle/assignment/
  idempotency columns are present.
- Every application table has **zero rows**: organisations, users, memberships,
  monitored services, health results, alert rules, evaluation states, alerts,
  incidents, incident-alert links, incident events and membership audit events.

The unchanged readiness helper independently verified successful V1–V13, script
names and source checksums:

```powershell
node .\tools\start-backend-readiness.mjs --check
```

Result: **exit 0**; "Check only: no backend or scheduler started."

Keycloak's container ID, creation/start timestamps, volume identity, mounts and
import-file hash matched their pre-operation snapshot. Discovery still returned
HTTP 200. No Keycloak administrative request or write occurred. This comparison
does not claim that a running service's volume is bit-for-bit immutable.

Hashes confirmed preservation of `AGENTS.md`, the existing readiness launcher,
all thirteen migration files and local infrastructure/E2E configuration.
Write/demo/screenshot flags remain disabled. No application processes/listeners
were present after execution. No other database was targeted.

## Commands and evidence

Local execution aids and metadata-only evidence are ignored under
`frontend/test-results/approved-flyway-init/`. They contain no credential values,
tokens, screenshots or application records. The execution guard refuses reuse
against a populated schema; these are not a general-purpose reset tool.

| Command/check | Actual result |
| --- | --- |
| `javac` compilation and Node syntax check | Passed. |
| `node frontend/test-results/approved-flyway-init/run.mjs --preflight` | Exit 0; READ ONLY database gate passed. |
| Same runner with `--execute-approved-v1-v13` | Exit 0; single approved migration operation. |
| `node frontend/test-results/approved-flyway-init/verify.mjs` | Exit 0; schema metadata and zero-row assertions passed. |
| `node tools/start-backend-readiness.mjs --check` | Exit 0; independent history/checksum verification. |

Application regression suites and Hibernate runtime validation were not run:
this task did not change application code or start Spring Boot, and it did not
authorise test database/container creation. Catalog checks establish the listed
schema facts, not a complete runtime or E2E acceptance pass.

## Remaining approval boundaries

1. Separately approve backend readiness startup with monitoring disabled for that
   process, then frontend startup. Use the [readiness commands](phase-4e-application-readiness-2026-11-02.md).
2. Verify health/discovery and use isolated authentication for authorised GET-only
   API checks. An unprovisioned identity can be rejected normally; do not invoke
   `/api/me/provision` or the normal E2E session helper without approval.
3. Obtain separate approval for local-user provisioning, memberships and monitoring-
   driven demonstration fixtures. No fixture UUIDs were fabricated or populated.

No service startup, commit, push, merge, branch switch or Phase 4F work occurred.
