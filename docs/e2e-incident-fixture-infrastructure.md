# Phase 4E incident fixture infrastructure

This tooling prepares 21 Alpha incidents through real HTTP observations, alert
evaluation and incident correlation. It does not create organisations, members,
users, Beta fixtures, assignments or initial comments. Both organisations retain
their normal INACTIVE status. Browser acceptance remains incomplete.

Implementation authorisation covers code and disposable tests only. The live
development provisioner has **not** been executed. Existing application processes,
Keycloak, private E2E configuration and write/capture flags must be preserved.

## Dataset and API contracts

The current pagination scenario requires more than 20 incidents. The minimum is
21 Alpha records: 16 RESOLVED historical incidents and five ongoing, initially
OPEN/unassigned incidents. Beta may remain empty for the existing switching and
foreign-incident 404 scenarios. This replaces the earlier 24 Alpha/two Beta plan.

The five services are HTTP/TEST, owned by `OpsPilot E2E`:

| Service name suffix after `opspilot-e2e-p4e-v1-` | Incidents | Mutation scenario |
| --- | --- | --- |
| `lifecycle` | 16 historical plus one ongoing | Lifecycle |
| `conflict` | One ongoing | Stale version |
| `owner-assignment` | One ongoing | OWNER assignment/reassignment/release |
| `comment` | One ongoing | Comment and idempotent replay |
| `engineer-claim` | One ongoing | ENGINEER claim/release |

For each outage, the evaluator records three real 503 responses and two real
200 responses. Default effective alert rules are enabled, HIGH, failures=3 and
recoveries=2; GET does not persist an alert-rule row. No rule PUT is needed.
Each recovered alert leaves its incident ongoing. Historical incidents use the
real status API, with current versions, for OPEN -> ACKNOWLEDGED -> RESOLVED.
The next outage starts only after that historical incident is resolved. This
preserves the single ongoing incident per service invariant. All services are
disabled through the production API when their observations are complete.

| Persistent table | Expected first provision |
| --- | --- |
| `monitored_services` | 5, all disabled at completion |
| `health_check_results` | 105 |
| `alert_rules` | 0 |
| `alert_evaluation_states` | 5 |
| `alerts` | 21, all RESOLVED |
| `incidents` | 21: 16 RESOLVED, 5 OPEN |
| `incident_alerts` | 21 |
| `incident_events` | 95: 21 each CREATED/ALERT_LINKED/ALERT_RESOLVED, 32 STATUS_CHANGED |

Users, organisations, memberships and membership audit receipts remain unchanged.
The API writes are five service POSTs, 32 status PATCHes and five disable PATCHes.
There are no direct SQL inserts. The 105 evaluations also update their five
counter/state rows. UUIDs, timestamps and response durations are real and vary.
Unexpected responses or history stop provisioning rather than extending the
dataset automatically.

All severities are HIGH. This meets the existing scenario contracts but does not
independently demonstrate filtering out another severity, every lifecycle state,
or all forms of cross-tenant isolation. Empty Beta tests the current cache and
foreign-ID behaviour; it does not demonstrate two populated tenant collections.

## Security boundary

`backend/src/test/java/com/opspilot/backend/e2e/` contains the standalone harness,
single-check adapter and simulator. They are never compiled into main classes or
the packaged backend. There is no production profile, setting or REST endpoint
that can enable the exception. Production `HealthTargetPolicy` is unchanged.

The explicitly registered `@TestConfiguration` creates only JPA repositories,
the actual runner/store/probe/evaluator/correlator, a clock and probe deadlines.
It has no component scan, web server, monitoring scheduler, Flyway initializer or
SQL initializer. Hibernate validates the existing schema. Flyway performs
validation only; no migrate, repair, clean or baseline method is called.

The test policy compares the original strings and permits only:

```text
baseUrl = http://127.0.0.1:8765
healthEndpoint = /health
```

It pins the socket to literal 127.0.0.1. Different hosts, ports, schemes,
credentials, queries, fragments, alternate IP forms and paths are rejected.
The production HTTP probe still performs the actual bounded socket request and
does not follow redirects. A redirect or unexpected status is not an accepted
fixture observation.

The simulator binds only 127.0.0.1:8765, accepts exact GET /health and Host, rejects
non-loopback clients, and serves only 200 or 503. Its response selection is
controlled through the harness's private stdin protocol, not an HTTP control
endpoint. An occupied port causes failure; no existing process is stopped.
Closing the harness closes the endpoint and releases its database lock.

The Node provisioner authenticates the dedicated OWNER using isolated hosted
Keycloak login with PKCE. OAuth callbacks are intercepted before the frontend:
it never invokes `/api/me/provision`. Tokens remain in memory and the stdin pipe,
never in argv, manifests, logs, screenshots, traces or browser state files.

The Java adapter independently validates signature, issuer, audience and expiry,
then requires verified email, the dedicated username, the expected ACTIVE local
user UUID and actual OWNER membership. Each check is restricted to the explicit
five returned service UUIDs and their exact Alpha/HTTP/TEST configurations.
Tokens and membership are checked again for each evaluation. Caller-supplied
roles grant no permission.

Direct runner invocation is necessary because the production health controller
provides GET latest/history only. The adapter does not construct observations
or call record/evaluate with fabricated evidence. The real runner probes HTTP;
the store, evaluator and correlator retain their transaction boundaries, locks,
deduplication and immutable audit rules. Existing REST operations use the running
backend with the OWNER's own bearer token.

## Dry run and future approved execution

From `frontend`:

```powershell
npm.cmd run e2e:fixtures
npm.cmd run e2e:fixtures:test
```

Dry-run is the default, prints only the planned inventory, and performs no
authentication, network, database, manifest or simulator operations.

Before a separately approved live run:

1. Run the full backend tests and package the application. The focused
   `FixtureInfrastructureTest` writes the resolved test classpath to ignored
   `backend/target/e2e-harness-classpath.txt` for the explicit Java launcher.
   Use the repository's documented cached Maven fallback if the Windows wrapper
   still fails. No new Maven plugin or runtime dependency is introduced.
2. Run the guarded readiness launcher with `--check`, never `--start` as part of
   provisioning. Reconfirm the running backend has monitoring disabled.
3. Copy `tools/e2e-fixtures-target.example.json` into the ignored
   `.opspilot-e2e/target.json` without overwriting an existing file. Fill the
   actual backend PID and read-only verified PostgreSQL system identifier.
   The template deliberately contains invalid placeholders, so it cannot run.
4. Verify the identifier using `SELECT current_database(),
   system_identifier::text FROM pg_control_system();` on the authorised local
   target. The harness also checks it over JDBC. If the configured DB account
   cannot read this metadata, stop; the tooling does not grant privileges.
5. Confirm the two exact organisation IDs, three local user IDs and membership
   roles still match the approval target. Keep the private E2E file and all
   write/demo/screenshot flags unchanged and disabled.

The Windows live launcher verifies the exact database container, volume, port
and local credentials without printing them; the backend PID must own port 8080
and explicitly disable monitoring. It runs the guarded V1-V13 checksum check.
The Java entry point pins JDBC to local port 5432/database `opspilot`, checks the
database system identifier/history, then validates the current migration source.
The standalone context cannot initialise an empty database.

Only after explicit fixture-write approval, the proposed command from `frontend`
is:

```powershell
npm.cmd run e2e:fixtures -- --execute --approval PROVISION_OPSPILOT_ALPHA_21_V1 --target ..\.opspilot-e2e\target.json
```

The approval string is a deliberate opt-in, not a replacement for operator
authorisation. **This command was not executed during implementation.** It does
not change any E2E environment values or flags. After approved provisioning and
verification, copy only the actual returned fixture IDs to the private file in
a separately authorised setup step.

## Journal, ownership and interrupted execution

The ignored `.opspilot-e2e/manifest.json` records the exact non-secret environment
identity, API-returned UUIDs and completed steps. It never stores raw API bodies,
credentials, subjects, emails or tokens. It writes an operation intent durably
before each API mutation/evaluation, then atomically replaces the manifest with
the receipt after success. A remaining `.new` file is preserved as interrupted
write evidence, not overwritten.

The local exclusive lock is acquired before authentication. A PostgreSQL session
advisory lock is held across creation and evaluation, preventing another harness
from provisioning the same organisation concurrently. Losing that connection
stops further checks. Production API users do not participate in that advisory
lock; unexpected resource/history changes are therefore also checked explicitly.

A rerun verifies the same target and recorded UUID ownership/configuration,
observation history, alert evidence and historical incident states. It does not
adopt resources by name. A completed run verifies/reuses its 21 incidents and
performs no further database writes. It never automatically replenishes fixtures.

On interruption:

- Preserve the manifest, `.new` file, lock and existing resources. Never reset the
  database, delete history or immediately repeat a POST/check.
- A partial run may leave owned services enabled. Keep global scheduling disabled
  and review them before any application restart; failure handling does not run
  automatic configuration writes or cleanup.
- Confirm the old Node/Java processes have exited and no request remains in
  flight. Remove a stale local lock only after that read-only verification.
  The database lock is released when its owning connection closes.
- A pending evaluation can be adopted only if reads show exactly one new scoped
  result with the expected HTTP status and all previous evidence still present.
  Zero or multiple results stop without replay.
- A pending lifecycle change requires exactly the expected version advance and
  one correctly attributed STATUS_CHANGED event. A pending disable requires the
  exact owned service to be disabled already. Otherwise stop for review.
- A lost service-creation response cannot be recovered by name alone. An operator
  must establish ownership of the exact UUID from authorised API evidence. With
  that explicit confirmation, the recovery command below checks its configuration
  and pre-operation UUID baseline and records only the receipt. It executes no
  service POST or evaluation:

```powershell
npm.cmd run e2e:fixtures -- --execute --approval PROVISION_OPSPILOT_ALPHA_21_V1 --target ..\.opspilot-e2e\target.json --recover-service <verified-uuid> --confirm-owned-resource
```

If both manifest versions survive, compare their pending operation and API-backed
receipt before choosing a verified version. No automatic repair is provided for
ambiguous outcomes. Resume the normal approved command only after reconciliation.

Successful acceptance leaves services disabled and assignments released. Comments
and all audit events remain immutable. Lifecycle tests continue through allowed
ongoing transitions on later runs; they do not reset incidents to OPEN. A terminal,
assigned or otherwise contaminated fixture stops readiness. Repair/replenishment
needs a separate reviewed operation and must retain existing records. Never run
destructive integration-test cleanup against development data.

## Independent Playwright selection and remaining acceptance

Read-only scenarios still accept `E2E_INCIDENT_ID`. Mutation scenarios require five
distinct actual IDs, selected with explicit Playwright fixture options:

| Scenario | Private variable |
| --- | --- |
| Lifecycle | `E2E_LIFECYCLE_INCIDENT_ID` |
| Conflict | `E2E_CONFLICT_INCIDENT_ID` |
| OWNER assignment | `E2E_OWNER_ASSIGNMENT_INCIDENT_ID` |
| Comment | `E2E_COMMENT_INCIDENT_ID` |
| ENGINEER claim | `E2E_ENGINEER_CLAIM_INCIDENT_ID` |

The manifest's `selection` maps these lanes to real incidents. The primary read
ID may reuse lifecycle. Missing mutation IDs block their scenarios rather than
falling back to the shared read ID; duplicate/invalid selections fail validation.
The API write guard permits only the scenario-selected incident. The strict
acceptance reporter still fails incomplete runs. No IDs are invented or populated
by this implementation task.

A successful future browser run adds eight human events: two status changes,
five assignment changes and one new comment. The replayed comment, stale PATCH
and VIEWER-denied PATCH must add no events. Every normal authenticated browser
session still enters the frontend's existing provisioning workflow; do not run
it under a read-only authorisation boundary.

The six responsive widths and all recruiter screenshots remain pending. Capture
requires separate approval and review of visible demonstration data. The tooling
does not enable E2E flags or start Phase 4F.

## Verification evidence

The [frontend reliability follow-up](frontend-regression-reliability-phase-4e.md)
resolves the eight UI-test failures from the infrastructure run. All original
assertions remain covered, with one long scenario split into two focused tests.
The complete 395-test suite passed both normal and seeded file-order runs; no
production component or fixture-infrastructure code was changed. Live browser
acceptance and fixture-write approval remain separate requirements.

Execution results are recorded in the [Phase 4E acceptance report](incident-dashboard-phase-4e.md#fixture-infrastructure-follow-up-2026-11-03).
The new integration test uses its own PostgreSQL 18.4 Testcontainer and asserts
the datasource URL before creating any fixtures. It drives the actual JavaScript
provisioner through MockMvc and the actual HTTP/check/store/evaluation/correlation
pipeline. A second run must create no observations or API mutations.

## Files changed in this implementation

| Area | Created or modified files |
| --- | --- |
| Backend test sources, created | `FixtureHarness.java`, `FixtureSingleCheck.java`, `FixtureDatabaseGuard.java`, `LocalFixtureEndpoint.java`, `FixtureInfrastructureTest.java`, `FixturePipelineIntegrationTest.java` under `backend/src/test/java/com/opspilot/backend/e2e/` |
| Disposable integration transport, created | `backend/src/test/resources/fixture-bridge.mjs` |
| Fixture tools, created | `authenticate.mjs`, `authenticate.test.mjs`, `cli.mjs`, `manifest.mjs`, `plan.mjs`, `provision.mjs`, `provision.test.mjs` under `frontend/tools/e2e-fixtures/` |
| Browser selection, created | `frontend/e2e/incident-fixtures.ts`, `frontend/e2e/incident-fixtures.unit.ts` |
| Browser setup, modified | `frontend/e2e/fixtures.ts`, `writes.spec.ts`, `environment.ts`, `environment.unit.ts`, `.env.example` |
| Tool configuration | Modified `.gitignore`, `frontend/package.json`, `frontend/eslint.config.js`; created `tools/e2e-fixtures-target.example.json` |
| Documentation | Created this guide; updated `README.md`, `docs/e2e-environment-fixture-setup.md`, `docs/playwright-e2e-phase-4e.md`, `docs/incident-dashboard-phase-4e.md` |

Pre-existing changes to AGENTS.md, user-provisioning documentation, readiness
reports and the guarded readiness launcher were preserved. No production source,
runtime dependency, migration or ignored credential file was changed.
