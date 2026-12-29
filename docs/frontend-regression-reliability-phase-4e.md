# Phase 4E frontend regression reliability

This follow-up investigates the eight failures reported during fixture
infrastructure implementation. Baseline failures were treated as defects in the
verification process, not as passes. No production component, API, authorisation
rule or backend code was changed.

## Reproduction and classification

The original full run reported 386 passed / 8 failed / 0 skipped. All eight also
failed in the previous ignored `git archive HEAD frontend` comparison at
`d01b4f7`, using the same installed dependencies. Its ten selected cases included
two additional registration-error parameter variants; 76 unselected cases were
not acceptance passes.

A fresh process was then used for each original case, with exact title filters
and `--maxWorkers=1`. Six failed individually; the generic registration-error and
explicit retry cases passed individually but failed in the original full run.
This distinguished deterministic cold-query/interaction costs from sequence/load
effects. Filtered-run unselected cases are reported separately from executed
tests throughout this investigation.

| Original test (file) | Expected result | Original actual result / stack location | Classification and demonstrated cause |
| --- | --- | --- | --- |
| `registry shows real active/resolved alerts, names, category, counts and details navigation` (`Alerting.test.tsx`) | Visible real fixture rows, summary counts, details navigation and evidence | Missing `View alert alert-1`; `wait-for.js:163` -> `query-helpers.js:86` -> original test line 91; DOM still showed Loading organisations | CPU-heavy document-wide accessibility query blocked pending mock/React work before the default 1,000 ms query deadline. Not an incorrect accessible name. |
| `registry shows actual ongoing/historical incidents and routes to full details and timeline` (`Incidents.test.tsx`) | Both incident states, service names, navigation, timeline and metadata | Missing title link at original line 70; subsequent diagnosis also exposed detail-heading waits and the 5,000 ms test budget | Same query starvation, cold lazy-module transformation, and too much repeated DOM work in one contract test. |
| `status, severity, service and sorting are applied on the server and Clear resets them` (`Incidents.test.tsx`) | Exact request parameters, actual replacement rows and cleared filters | Missing initial title at original line 84; after that was fixed, the disappearance wait could complete during loading | Query cost plus a genuine test-side asynchronous assumption: hiding the previous response does not mean the replacement response has rendered. |
| `pagination is bounded, server-driven and resets after filters change` (`Incidents.test.tsx`) | Page 0/1 requests for 21 records, bounded controls and reset to page 0 | Missing `Outage 21` at original line 97; diagnostic DOM also captured the lazy-route Loading incidents fallback | Cold route transformation and broad repeated role/name scans were included in data/UI readiness waits. |
| `large registries paginate locally and search resets to the first result page` (`ServicesPage.test.tsx`) | 25/13/1 visible links, correct ordering/counts/control states and one collection request | 5,000 ms timeout at original line 116 | Repeated whole-table visibility scans and per-character setup work exhausted the budget. A profile reached the Previous-page action at about 5,512 ms, before search assertions. |
| `submission failure preserves entries and displays the API error: Error: Could not create monitored service` (`AddServicePage.test.tsx`) | Exact API error, preserved values, enabled submit and no navigation | 5,000 ms timeout at original line 147; passes in isolation | Expensive character-by-character valid-fixture setup under load. An unconsumed one-shot rejection could survive into the next test. |
| `a failed registration can be retried explicitly` (`AddServicePage.test.tsx`) | Temporary failure, explicit second submission and exactly two calls | Expected Temporary failure but received another queued error; original line 165; passes in isolation | Mock leakage: `clearAllMocks()` clears history, not unused `mockRejectedValueOnce` implementations. |
| `an old tenant's pending creation cannot navigate or overwrite the new tenant's draft` (`AddServicePage.test.tsx`) | Invalidate the old tenant, retain the new draft and do not navigate | Invalidation not observed at original line 195; fresh individual runs also timed out during setup | Expensive setup, inherited mock state, and no explicit proof that the old request had started before switching tenant. |

The relevant mock queue behaviour was reproduced using the installed
`@vitest/spy`: clearing calls retained a queued prior rejection; resetting and
re-seeding used the current response. The original production mutation already
scopes invalidation to the submitted organisation and prevents navigation after
unmount. It did not require modification.

| Case, in the order above | Fresh individual before fixes | Original full run | HEAD snapshot | Final individual | Both final complete runs |
| --- | --- | --- | --- | --- | --- |
| Alert registry | Failed | Failed | Failed | Passed | Passed |
| Incident registry/navigation | Failed | Failed | Failed | Passed | Passed |
| Incident filters/sorting | Failed | Failed | Failed | Passed | Passed |
| Incident pagination | Failed | Failed | Failed | Passed | Passed |
| Service pagination/search | Failed | Failed | Failed | Passed | Passed |
| Generic registration error | Passed | Failed | Failed | Passed | Passed |
| Explicit registration retry | Passed | Failed | Failed | Passed | Passed |
| Old tenant's pending creation | Failed | Failed | Failed | Passed | Passed |

## Measurements and fixes

A diagnostic in the actual Alerting fixture measured approximately 1,146 ms for
an unsuccessful document-wide link query, before any mocked fetch had started.
The same lookup scoped to the main content took about 2 ms. A separate static DOM
benchmark confirmed accessibility/style computation costs without React or a
backend. These are local diagnostic observations, not application performance
claims.

The changes are limited to tests and their runner:

- Scope alert queries to the rendered main content instead of repeatedly scanning
  sidebar/account navigation. Keep Organisation-selector queries document-wide.
- Preload the two lazy incident modules for contract tests so Vite's cold module
  transformation is not part of the UI deadline. App's lazy boundaries remain
  unchanged; deferred-response/loading and tenant-isolation tests remain present.
- Wait for the incident registry's real `aria-busy=false` state. Assert the new
  filtered record as well as absence of the old one. Narrow exact accessible-name
  checks to the known record cell; visibility checks are still enabled.
- Split the long incident scenario into list/navigation/timeline and direct-detail
  metadata/permission cases. Every original assertion is retained; the suite gains
  one test. There is no expected-failure or skipped-test conversion.
- Cache stable pagination controls/status and query the first service row instead
  of rechecking every link to inspect its first element. Retain all 25/13/1 counts,
  ordering, bounds, search reset and request-count assertions. Paste the search
  string through user-event; dedicated typing tests remain unchanged.
- Seed valid registration fields with DOM change events. The real change handlers,
  resolver, submission and error flow still run. Keep user-event submission,
  retry, selector, focus and dedicated keyboard/blur tests.
- Reset and re-seed service API mocks between cases. Unmount rendered consumers
  before clearing their QueryClients and restoring global fetch mocks.
- Establish the actual old-organisation request before switching tenant in the
  pending-request case. Its invalidation, draft and navigation assertions remain
  strict.
- Bound Vitest to two jsdom workers. The runner reports 16 logical CPUs; host-based
  fan-out caused substantial contention in the earlier runs. Isolation remains
  enabled. No test timeout, hook timeout or Testing Library timeout was increased.
- Install a default fetch guard in test setup. Per-file mocks override it; restoring
  a mock restores the guard, never native fetch. Teardown asserts it was not called.
  The complete suite therefore does not require the development API, database or
  Keycloak and cannot use an unstubbed application fetch accidentally.

No arbitrary sleep, hidden-element query override, fake-timer workaround, cache
pre-seeding or weakened assertion was introduced.

## Execution evidence

Ignored JSON/log evidence is in
`frontend/test-results/frontend-regression-recovery/`. Reports contain unit
fixtures, not local E2E credentials or access tokens.

| Run | Passed | Failed | Skipped/unselected |
| --- | ---: | ---: | ---: |
| Fresh original cases, individually, before fixes | 2 | 6 | 160 unselected across eight processes |
| Initial scoped-query attempt | 4 | 4 | 160 unselected |
| Intermediate diagnostic guard-hook attempt | 0 | 8 | 160 unselected |
| Scoped readiness / corrected guard iteration | 4 | 4 | 160 unselected |
| Intermediate individual timing checks | 2 | 6 | 160 unselected |
| First affected-file run | 84 | 2 | 0 |
| Final affected-file run | **87** | **0** | **0** |
| Final original cases, individually | **8** | **0** | 163 unselected across eight processes |
| Complete suite, run 1 | **395** | **0** | **0** |
| Complete suite, seeded file-order run 2 | **395** | **0** | **0** |
| Post-type-check complete suite, final run 1 | **395** | **0** | **0** |
| Post-type-check complete suite, final seeded run 2 | **395** | **0** | **0** |

Other explicitly filtered diagnostics: expanded alert DOM (0 passed / 1 failed /
25 unselected), role-query measurement (0/1/26), interaction profiling (0/2/39),
the first two-case check (1/1/39) and the scoped two-case profile (2/0/39). These
were investigation steps, not complete regression or acceptance runs.

The intermediate guard-hook failure was introduced during diagnosis: an arrow
hook returned a mock function, which Vitest treated as a cleanup callback. It was
corrected to return void before final verification and is not attributed to the
original eight failures. Temporary profiling code was removed.

The first standalone TypeScript check found an unsupported `exact` option on a
role query. It was removed: a string `name` already uses exact matching. The
subsequent type check, build and both additional complete runs passed.

| Additional final check | Result |
| --- | --- |
| `npm.cmd run e2e:fixtures:test` | 12 passed, 0 failed/skipped. |
| `npm.cmd run lint` | Passed. |
| `npx.cmd tsc -b` | Passed. |
| `npm.cmd run build` | Passed; TypeScript and Vite production output. |
| `npm.cmd run e2e:list` | 30 scenarios discovered; no scenario executed. |
| Production artefacts | No fixture-infrastructure or test-network-guard markers in frontend dist; no fixture helpers/resources in the existing backend JAR. |
| Protected files | AGENTS.md, private environment/configuration and existing frontend/backend fixture-infrastructure hashes match the pre-task snapshot. |
| `git diff --check` | Passed. |

The frontend suite has 23 files. All complete runs have zero skipped tests and
no unhandled runtime-error result. Only the explicitly filtered diagnostic and
individual invocations leave unrelated cases unselected.

Commands for the final validation:

```powershell
# Each original title is run separately with an exact title filter.
npm.cmd run test:run -- src/test/Incidents.test.tsx --maxWorkers=1 --testNamePattern '<exact title>'

# All affected files, with every case executed.
npm.cmd run test:run -- src/test/Alerting.test.tsx src/test/Incidents.test.tsx src/test/ServicesPage.test.tsx src/test/AddServicePage.test.tsx

npm.cmd run test:run
npm.cmd run test:run -- --sequence.shuffle.files --sequence.seed=20261103
npm.cmd run e2e:fixtures:test
npm.cmd run lint
npx.cmd tsc -b
npm.cmd run build
npm.cmd run e2e:list
git diff --check
```

The actual runs add JSON reporter/output-file options to retain exact results.
No backend tests are rerun: backend source and the fixture harness are unchanged.
The previous 873-pass backend result remains historical evidence.

## Scope and remaining limits

Modified files: `frontend/src/test/Alerting.test.tsx`, `Incidents.test.tsx`,
`ServicesPage.test.tsx`, `AddServicePage.test.tsx`, `setup.ts`,
`frontend/vite.config.ts`, README testing guidance, this report and the two
Phase 4E fixture/verification reports.

The existing uncommitted fixture infrastructure and AGENTS.md are preserved.
No live provisioner, authenticated browser acceptance, application-data write,
membership change, E2E flag update, screenshot, PostgreSQL/Keycloak restart or
service-control command was performed. Unit evidence does not prove real browser layout, authentication or
responsive acceptance. Local repeated runs are not a claim that frontend CI or
Phase 4E browser acceptance is complete. Phase 4F remains outside scope.
