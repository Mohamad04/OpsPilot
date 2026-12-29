import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Manifest, exclusiveLock } from './manifest.mjs';
import { Provisioner } from './provision.mjs';
import { ALPHA, BETA, OWNER, ENGINEER, VIEWER, API, LANES, inventory, serviceBody, validateTarget } from './plan.mjs';

const target = () => ({ version: 1, apiOrigin: API, organisationId: ALPHA, betaId: BETA, ownerId: OWNER, engineerId: ENGINEER, viewerId: VIEWER,
    jdbcUrl: 'jdbc:postgresql://127.0.0.1:5432/opspilot', container: 'opspilot-postgres-1', volume: 'opspilot_postgres_data', systemIdentifier: '1234567890123456789', backendPid: 123 });
const temporary = t => {
    const directory = mkdtempSync(join(tmpdir(), 'opspilot-fixture-unit-'));
    t.after(() => {
        const actual = realpathSync(directory);
        if (dirname(actual) !== realpathSync(tmpdir()) || !basename(actual).startsWith('opspilot-fixture-unit-')) throw Error('Temporary cleanup target changed');
        rmSync(actual, { recursive: true, force: true });
    });
    return directory;
};
const manifest = t => new Manifest(join(temporary(t), 'manifest.json'), target());
const fixtureService = (id, lane = 'lifecycle') => ({ ...serviceBody(lane), id, organisationId: ALPHA, enabled: true });

test('dry run is the default and never needs credentials, a target or a database connection', () => {
    const result = spawnSync(process.execPath, ['tools/e2e-fixtures/cli.mjs'], { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8', env: {} });
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout).inventory, inventory);
    assert.equal(JSON.parse(result.stdout).writesExecuted, false);
});

test('live approval target rejects wrong database, tenant, identity, API, volume and malformed identifiers', () => {
    assert.deepEqual(validateTarget(target()), target());
    for (const field of Object.keys(target())) {
        const invalid = { ...target(), [field]: field === 'backendPid' ? 0 : 'wrong' };
        assert.throws(() => validateTarget(invalid));
    }
});

test('durable completed steps are reused and cannot silently change their input', async t => {
    const file = manifest(t); let calls = 0;
    const id = randomUUID();
    await file.step('service/lifecycle', { kind: 'create', lane: 'lifecycle' }, async () => { calls++; return { id }; });
    const reopened = new Manifest(file.path, target());
    assert.deepEqual(await reopened.step('service/lifecycle', { kind: 'create', lane: 'lifecycle' }, () => { throw Error('must not execute'); }), { id });
    assert.equal(calls, 1);
    await assert.rejects(() => reopened.step('service/lifecycle', { kind: 'create', lane: 'comment' }, () => {}));
    assert.throws(() => new Manifest(file.path, { ...target(), organisationId: BETA }));
});

test('failed or lost write remains pending across process restarts and cannot be replayed', async t => {
    const file = manifest(t); let calls = 0;
    await assert.rejects(() => file.step('service/lifecycle', { kind: 'create', lane: 'lifecycle', beforeIds: [] }, async () => { calls++; throw Error('lost response'); }));
    const reopened = new Manifest(file.path, target());
    assert.equal(reopened.data.pending.key, 'service/lifecycle');
    await assert.rejects(() => reopened.step('other', {}, () => { calls++; }));
    await assert.rejects(() => new Provisioner(reopened, () => { throw Error('no network expected'); }, {}).reconcile(), /Creation response was lost/);
    assert.equal(calls, 1);
});

test('single new observation can be reconciled without evaluating again; zero or multiple results stop', async t => {
    const file = manifest(t), serviceId = randomUUID(), old = randomUUID(), next = randomUUID();
    file.data.pending = { key: 'lifecycle/0/check/1', input: { kind: 'check', lane: 'lifecycle', serviceId, beforeIds: [old], httpStatusCode: 503 } }; file.save();
    let rows = [{ id: old, organisationId: ALPHA, monitoredServiceId: serviceId, status: 'DOWN', httpStatusCode: 503 }];
    const api = async (method, path) => { assert.equal(method, 'GET'); return path.includes('/health/history') ? rows : fixtureService(serviceId); };
    const provisioner = new Provisioner(file, api, { check: () => { throw Error('must never repeat'); } });
    await assert.rejects(() => provisioner.reconcile(), /ambiguous/);
    rows = [{ ...rows[0], id: next }, ...rows];
    await provisioner.reconcile();
    assert.equal(file.data.pending, null); assert.equal(file.data.steps['lifecycle/0/check/1'].receipt.id, next);
    file.data.pending = { key: 'later', input: { kind: 'check', lane: 'lifecycle', serviceId, beforeIds: [], httpStatusCode: 503 } };
    await assert.rejects(() => provisioner.reconcile(), /ambiguous/);
});

test('lifecycle recovery requires the expected version and one correctly attributed immutable event', async t => {
    const file = manifest(t), serviceId = randomUUID(), incidentId = randomUUID(), eventId = randomUUID();
    file.data.pending = { key: 'lifecycle/0/RESOLVED', input: { kind: 'status', lane: 'lifecycle', serviceId, incidentId, status: 'RESOLVED', expectedVersion: 3, beforeEvents: [] } }; file.save();
    let actorUserId = ENGINEER;
    const api = async (method, path) => {
        assert.equal(method, 'GET');
        if (path.includes('/events')) return { content: [{ id: eventId, eventType: 'STATUS_CHANGED', newStatus: 'RESOLVED', actorUserId }], last: true };
        if (path.includes('/incidents/')) return { id: incidentId, status: 'RESOLVED', version: 4 };
        return fixtureService(serviceId);
    };
    const provisioner = new Provisioner(file, api, {});
    await assert.rejects(() => provisioner.reconcile(), /ambiguous/);
    actorUserId = OWNER; await provisioner.reconcile(); assert.equal(file.data.pending, null);
});

test('lost creation requires an explicit owned UUID, baseline comparison and exact service configuration', async t => {
    const file = manifest(t), id = randomUUID();
    file.data.pending = { key: 'service/lifecycle', input: { kind: 'create', lane: 'lifecycle', beforeIds: [] } }; file.save();
    let service = fixtureService(id);
    const provisioner = new Provisioner(file, async (method, path) => { assert.equal(method, 'GET'); return path.endsWith('/monitored-services') ? [service] : service; }, {});
    await assert.rejects(() => provisioner.recoverCreation(id, false));
    service = { ...service, organisationId: BETA };
    await assert.rejects(() => provisioner.recoverCreation(id, true));
    service = fixtureService(id); await provisioner.recoverCreation(id, true);
    assert.equal(file.data.steps['service/lifecycle'].receipt.id, id);
});

test('existing names never establish ownership and concurrent provisioners cannot acquire the same lock', async t => {
    const directory = temporary(t), path = join(directory, 'provision.lock');
    const release = exclusiveLock(path);
    assert.throws(() => exclusiveLock(path), /lock exists/);
    release(); const second = exclusiveLock(path); second();
    const file = new Manifest(join(directory, 'manifest.json'), target());
    const api = async (method, path) => {
        assert.equal(method, 'GET');
        if (path.endsWith('/monitored-services') && path.includes(ALPHA)) return [fixtureService(randomUUID())];
        if (path.includes('/members')) return { content: path.includes(ALPHA) ? [{ userId: OWNER, role: 'OWNER' }, { userId: ENGINEER, role: 'ENGINEER' }, { userId: VIEWER, role: 'VIEWER' }] : [{ userId: OWNER, role: 'OWNER' }], last: true };
        if (path.includes('/monitored-services')) return [];
        if (path.includes('/incidents') || path.includes('/alerts')) return { content: [], last: true };
        return { id: path.includes(ALPHA) ? ALPHA : BETA, currentUserId: OWNER, currentUserRole: 'OWNER', status: 'INACTIVE', slug: path.includes(ALPHA) ? 'opspilot-e2e-alpha-20261102-01' : 'opspilot-e2e-beta-20261102-01' };
    };
    await assert.rejects(() => new Provisioner(file, api, {}).run(), /Unrecorded service/);
    assert.equal(existsSync(file.path), false);
});

test('interrupted atomic manifest write is preserved and evaluator extras never enter receipts', async t => {
    const file = manifest(t), serviceId = randomUUID(), resultId = randomUUID();
    const provisioner = new Provisioner(file, async () => [], { check: async () => ({ id: resultId, status: 'UP', httpStatusCode: 200, token: 'must-not-persist' }) });
    await provisioner.observe('lifecycle', serviceId, 0, 0, 200);
    assert.equal(readFileSync(file.path, 'utf8').includes('must-not-persist'), false);
    writeFileSync(file.path + '.new', 'interrupted');
    assert.throws(() => file.save());
    assert.equal(readFileSync(file.path + '.new', 'utf8'), 'interrupted');
});

test('fixture plan uses precisely five lanes and does not require stored alert rules or Beta records', () => {
    assert.equal(LANES.length, 5); assert.equal(new Set(LANES).size, 5);
    assert.equal(inventory.incidents, 21); assert.equal(inventory.healthCheckResults, 105); assert.equal(inventory.incidentEvents, 95);
    assert.equal(inventory.storedAlertRules, 0); assert.equal(inventory.betaFixtures, 0);
});
