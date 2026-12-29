# Phase 4E: approved E2E organisations and memberships

On 2026-11-02, the approved onboarding and membership APIs created exactly two
dedicated E2E organisations and the four intended memberships. No monitoring,
alert, incident or comment fixture was created. Full browser acceptance remains
pending.

## Actual resources

| Fixture | Name / slug | Organisation UUID | Current domain status |
| --- | --- | --- | --- |
| Alpha | `OpsPilot E2E Alpha 20261102-01` / `opspilot-e2e-alpha-20261102-01` | `1bed9132-041e-4ccc-b39c-b8812dd8208f` | INACTIVE |
| Beta | `OpsPilot E2E Beta 20261102-01` / `opspilot-e2e-beta-20261102-01` | `c98e88a0-a767-4daa-b67a-7ec96efd67e2` | INACTIVE |

These resources are reserved for Phase 4E demonstration fixtures. Reuse their
verified IDs rather than repeating the creation procedure. Reverify ownership,
membership and actual state before any subsequently approved write.

| Organisation | Dedicated identity / local user UUID | Actual role | Membership UUID |
| --- | --- | --- | --- |
| Alpha | OWNER / `e5811a46-3e51-4212-8705-86e93a5e22f6` | OWNER | `2a3c6b70-4a3f-4e43-8f09-58aad1676be5` |
| Alpha | ENGINEER / `2248e78d-e7cd-4027-ab1c-9113d0deb719` | ENGINEER | `b7ed092f-8b02-42a9-a9ea-75b0470eb938` |
| Alpha | VIEWER / `708ba944-35df-4782-971d-9964ea4e2b3a` | VIEWER | `d49d3c0c-a08b-4d2c-9893-3c6d94802308` |
| Beta | OWNER / `e5811a46-3e51-4212-8705-86e93a5e22f6` | OWNER | `ced270be-e915-4339-a336-e89ee121eaf3` |

The three user UUIDs are the existing [provisioned local identities](phase-4e-local-user-provisioning-2026-11-02.md),
not Keycloak subjects. ENGINEER and VIEWER have no Beta membership. There are no
ADMIN memberships or duplicate organisation/user pairs.

## Preflight and actual writes

AGENTS.md, README, the setup/membership contracts, organisation controllers,
application services and assignment eligibility policy were inspected. READ ONLY
checks confirmed three ACTIVE users, no organisations/memberships/audit receipts
or monitoring/incident records, the expected local `opspilot` development target,
and successful V1–V13 with matching source checksums. Monitoring remained disabled
on the original running backend.

Fresh isolated hosted PKCE logins verified the exact dedicated usernames, verified
email claims, JWT issuer/signature/audience/expiry and their existing local subject
associations before writing. Initial authorised organisation lists were empty.
Callbacks were intercepted before the frontend; no `/api/me/provision` call or
Keycloak administration was performed.

Exactly four application POSTs were made using the dedicated OWNER's own token:

1. `POST /api/organisations` for Alpha: 201, with its creator's OWNER membership
   created by the existing transactional onboarding use case.
2. `POST /api/organisations/{alphaId}/members` for the known ENGINEER local UUID
   and role ENGINEER: 201.
3. The same Alpha membership endpoint for the VIEWER UUID and role VIEWER: 201.
4. `POST /api/organisations` for Beta: 201, with the same local creator as OWNER.

The two membership administration POSTs also created **two immutable ADDED audit
receipts** through the normal application transaction. Their actor, target,
membership, organisation and role metadata matched the intended operations.
Owner bootstrap does not append that administration receipt in the current use
case. No role PATCH, membership DELETE, SQL insertion or extra test mutation ran.

## Onboarding default and helper correction

`Organisation.create` defaults the organisation status to **INACTIVE**. The
creator's OWNER membership is nevertheless established normally, and the current
organisation/membership read APIs accept it under their existing rules.

The first execution helper incorrectly asserted ACTIVE after Alpha's successful
201. It stopped before adding members. READ ONLY inspection confirmed the sole
committed Alpha and its correct OWNER; the helper assertion was corrected to the
actual source contract. The remaining approved operations resumed using that
exact verified Alpha. Its creation POST was **not repeated** and no status was
changed. Both organisations retain their normal INACTIVE default.

The current organisation controller exposes creation and scoped reads, not an
activation route. No endpoint was invented or security rule altered. Future
fixture setup must use the actual monitoring contracts; this task did not test
service creation or incident assignment.

## Verification evidence

- Each identity's Alpha detail response returned its expected **local**
  `currentUserId` and exact `currentUserRole`. OWNER stayed OWNER; ENGINEER and
  VIEWER received only their intended roles.
- All three identities read Alpha's real paginated directory: exactly three
  distinct memberships with the expected user IDs/roles.
- OWNER's organisation list contained Alpha and Beta; ENGINEER/VIEWER lists
  contained Alpha only. Beta's OWNER directory contained exactly one membership.
- For each of ENGINEER and VIEWER, Beta detail, member directory, service registry,
  alert list and incident list GETs each returned **404**: ten actual cross-tenant
  denial checks. No response was mocked and no authorisation rule was relaxed.
- READ ONLY SQL independently verified exactly **2 organisations, 4 memberships,
  2 membership audit receipts**, correct roles/actors and zero duplicate pairs.
- Users remain the same three ACTIVE identities. Services, observations, alert
  rules/evaluation states, alerts, incidents, links and incident events remain zero.
- Flyway history/checksums were identical before/after; the readiness `--check`
  still exits 0. Original backend/frontend processes and Keycloak container/start/
  mount identity remain unchanged; monitoring remains disabled.

Role contexts and directory access were tested against the running backend.
Role-based mutation-denial scenarios were not executed: additional mutations
were outside this minimum-write task. No claim of full UI, incident, responsive
or screenshot acceptance is made.

## Private environment and remaining gate

Only these three values were updated in ignored `frontend/.env.e2e.local`, after
the authorised API and SQL checks passed:

```dotenv
E2E_ORGANISATION_ID=1bed9132-041e-4ccc-b39c-b8812dd8208f
E2E_SECOND_ORGANISATION_ID=c98e88a0-a767-4daa-b67a-7ec96efd67e2
E2E_ASSIGNEE_USER_ID=2248e78d-e7cd-4027-ab1c-9113d0deb719
```

The assignee value came from Alpha's verified ENGINEER directory entry; its user
is ACTIVE and meets the current role-based eligibility policy. No actual incident
assignment was attempted. All other environment values/lines, credentials and
comments were preserved. `E2E_INCIDENT_ID` remains blank; write/demo/screenshot
flags remain disabled.

`npm.cmd run e2e:check-env` reports the three UUIDs PRESENT and exits **1** for the
missing incident and disabled consent gates. This is expected incomplete setup,
not a failed authentication check or an acceptance pass. The checker itself is
format-only; the live verification evidence is listed above.

Node syntax, actual API/SQL assertions, readiness history/checksum checks and
documentation checks were used. No product source or migration changed; full
regression/Playwright acceptance suites were not run. Ignored, non-secret receipts
are under `frontend/test-results/approved-organisations/`; no token, password,
email address, browser state, trace, HAR or screenshot was saved.

Next, obtain separate approval for controlled HTTP monitoring targets, services,
alert rules and scheduler operation needed to produce real correlated incidents.
Reconcile the [planned dataset](e2e-environment-fixture-setup.md#step-3--deterministic-dataset-design-not-provisioned)
with these existing organisations and memberships. Only then can a real incident
UUID be recorded. Capture/write flags require their own data/consent checks.

No restart, container/volume operation, commit, push, merge, branch switch or
Phase 4F work occurred. The existing uncommitted changes were preserved.
