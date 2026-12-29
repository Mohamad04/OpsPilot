import { isDeepStrictEqual } from 'node:util';
import { LANES, serviceBody, uuid } from './plan.mjs';

const ongoing = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED'];

export class Provisioner {
    constructor(manifest, api, evaluator) {
        this.manifest = manifest; this.api = api; this.evaluator = evaluator;
        this.org = manifest.data.target.organisationId;
        this.root = `/api/organisations/${this.org}`;
    }
    get(path) { return this.api('GET', path); }
    async pages(path) {
        const values = [];
        for (let page = 0; page < 100; page++) {
            const data = await this.get(`${path}${path.includes('?') ? '&' : '?'}page=${page}&size=100`);
            if (!Array.isArray(data.content) || data.totalPages > 100) throw Error('Unexpected pagination');
            values.push(...data.content);
            if (data.last || page + 1 >= data.totalPages) return values;
        }
        throw Error('Pagination bound exceeded');
    }
    validateService(service, lane) {
        uuid(service.id);
        const expected = serviceBody(lane);
        if (service.organisationId !== this.org || Object.entries(expected).some(([key, value]) => service[key] !== value)) throw Error('Owned service configuration changed');
        return service;
    }
    async service(id, lane) { return this.validateService(await this.get(`${this.root}/monitored-services/${uuid(id)}`), lane); }
    async history(id) {
        const rows = await this.get(`${this.root}/monitored-services/${id}/health/history?limit=100`);
        if (!Array.isArray(rows) || rows.some(row => row.organisationId !== this.org || row.monitoredServiceId !== id)) throw Error('Unexpected observation scope');
        return rows;
    }
    async verifyScope() {
        const target = this.manifest.data.target;
        for (const [id, slug] of [[this.org, 'opspilot-e2e-alpha-20261102-01'], [target.betaId, 'opspilot-e2e-beta-20261102-01']]) {
            const org = await this.get(`/api/organisations/${id}`);
            if (org.id !== id || org.slug !== slug || org.currentUserId !== target.ownerId || org.currentUserRole !== 'OWNER' || org.status !== 'INACTIVE') throw Error('Organisation context differs from the approved state');
        }
        const members = await this.pages(`${this.root}/members`);
        const expected = [[target.ownerId, 'OWNER'], [target.engineerId, 'ENGINEER'], [target.viewerId, 'VIEWER']];
        if (members.length !== 3 || expected.some(([id, role]) => !members.some(member => member.userId === id && member.role === role))) throw Error('Alpha memberships changed');
        const betaMembers = await this.pages(`/api/organisations/${target.betaId}/members`);
        if (betaMembers.length !== 1 || betaMembers[0].userId !== target.ownerId || betaMembers[0].role !== 'OWNER') throw Error('Beta memberships changed');
        if ((await this.get(`/api/organisations/${target.betaId}/monitored-services`)).length
                || (await this.pages(`/api/organisations/${target.betaId}/incidents`)).length
                || (await this.pages(`/api/organisations/${target.betaId}/alerts`)).length) throw Error('Beta is no longer empty');
        const services = await this.get(`${this.root}/monitored-services`);
        const owned = LANES.map(lane => this.manifest.data.steps[`service/${lane}`]?.receipt.id).filter(Boolean);
        if (services.length !== owned.length || services.some(service => !owned.includes(service.id))) throw Error('Unrecorded service: stop rather than adopt by name');
        for (const lane of LANES) {
            const receipt = this.manifest.data.steps[`service/${lane}`]?.receipt;
            if (receipt) this.validateService(services.find(service => service.id === receipt.id) ?? {}, lane);
        }
        const ownedSet = new Set(owned);
        for (const path of ['incidents', 'alerts']) {
            if ((await this.pages(`${this.root}/${path}`)).some(row => !ownedSet.has(row.monitoredServiceId))) throw Error('Unowned incident or alert exists');
        }
    }
    async reconcile() {
        const pending = this.manifest.data.pending;
        if (!pending) return;
        const { kind, serviceId, lane } = pending.input;
        if (kind === 'create') throw Error('Creation response was lost: verify an exact UUID and use explicit owned-resource recovery; never retry POST');
        await this.service(serviceId, lane);
        if (kind === 'check') {
            const rows = await this.history(serviceId);
            const extra = rows.filter(row => !pending.input.beforeIds.includes(row.id));
            if (extra.length !== 1 || !pending.input.beforeIds.every(id => rows.some(row => row.id === id))
                || extra[0].httpStatusCode !== pending.input.httpStatusCode
                || extra[0].status !== (pending.input.httpStatusCode === 200 ? 'UP' : 'DOWN')) throw Error('Observation outcome is ambiguous; no replay permitted');
            this.manifest.finish({ id: uuid(extra[0].id), status: extra[0].status, httpStatusCode: extra[0].httpStatusCode });
        } else if (kind === 'status') {
            const incident = await this.get(`${this.root}/incidents/${pending.input.incidentId}`);
            const events = await this.pages(`${this.root}/incidents/${incident.id}/events`);
            const extra = events.filter(event => !pending.input.beforeEvents.includes(event.id));
            if (incident.status !== pending.input.status || incident.version !== pending.input.expectedVersion + 1
                || extra.length !== 1 || extra[0].eventType !== 'STATUS_CHANGED' || extra[0].newStatus !== incident.status
                || extra[0].actorUserId !== this.manifest.data.target.ownerId) throw Error('Lifecycle outcome is ambiguous; no replay permitted');
            this.manifest.finish({ id: uuid(incident.id), status: incident.status, version: incident.version });
        } else if (kind === 'disable') {
            if ((await this.service(serviceId, lane)).enabled !== false) throw Error('Disable outcome is ambiguous; inspect before recovery');
            this.manifest.finish({ id: serviceId, enabled: false });
        } else throw Error('Unknown pending operation');
    }
    async recoverCreation(id, ownershipConfirmed) {
        const pending = this.manifest.data.pending;
        if (!ownershipConfirmed || pending?.input.kind !== 'create') throw Error('Explicit owned-resource confirmation and pending creation required');
        const service = await this.service(uuid(id), pending.input.lane);
        if (pending.input.beforeIds.includes(id) || !service.enabled) throw Error('Recovery UUID was not created by the pending operation');
        const current = await this.get(`${this.root}/monitored-services`);
        if (current.length !== pending.input.beforeIds.length + 1 || current.some(row => row.id !== id && !pending.input.beforeIds.includes(row.id))) throw Error('Creation recovery is ambiguous');
        this.manifest.finish({ id });
    }
    async observe(lane, serviceId, cycle, position, httpStatusCode) {
        const key = `${lane}/${cycle}/check/${position}`;
        // Existing receipts are checked against the full final history by verifyOwnedHistory.
        if (this.manifest.data.steps[key]) return this.manifest.data.steps[key].receipt;
        const rows = await this.history(serviceId);
        const previousResultId = rows[0]?.id ?? null;
        return this.manifest.step(key, { kind: 'check', lane, serviceId, httpStatusCode, beforeIds: rows.map(row => row.id) }, async () => {
            const result = await this.evaluator.check(serviceId, httpStatusCode, previousResultId);
            if (result.httpStatusCode !== httpStatusCode || result.status !== (httpStatusCode === 200 ? 'UP' : 'DOWN')) throw Error('Unexpected evaluator receipt');
            return { id: uuid(result.id), status: result.status, httpStatusCode: result.httpStatusCode };
        });
    }
    async transition(lane, serviceId, cycle, incidentId, status) {
        const key = `${lane}/${cycle}/${status}`;
        if (this.manifest.data.steps[key]) return;
        const incident = await this.get(`${this.root}/incidents/${incidentId}`);
        const alerts = await this.pages(`${this.root}/monitored-services/${serviceId}/alerts`);
        if (alerts.some(alert => alert.status === 'ACTIVE')) throw Error('Recover alerts before resolving incidents');
        const events = await this.pages(`${this.root}/incidents/${incidentId}/events`);
        await this.manifest.step(key, { kind: 'status', lane, serviceId, incidentId, status, expectedVersion: incident.version, beforeEvents: events.map(event => event.id) }, async () => {
            const next = await this.api('PATCH', `${this.root}/incidents/${incidentId}/status`, { status, expectedVersion: incident.version });
            if (next.id !== incidentId || next.status !== status || next.version !== incident.version + 1) throw Error('Unexpected transition response');
            return { id: uuid(next.id), status: next.status, version: next.version };
        });
    }
    async verifyOwnedHistory() {
        for (const lane of LANES) {
            const receipt = this.manifest.data.steps[`service/${lane}`]?.receipt;
            if (!receipt) continue;
            const rows = await this.history(receipt.id);
            const checks = Object.values(this.manifest.data.steps).filter(step => step.input.kind === 'check' && step.input.serviceId === receipt.id);
            if (rows.length !== checks.length || checks.some(step => !rows.some(row => row.id === step.receipt.id && row.httpStatusCode === step.receipt.httpStatusCode && row.status === step.receipt.status))) throw Error('Observation history differs from manifest');
        }
        const triggers = new Set(Object.entries(this.manifest.data.steps).filter(([key]) => /\/check\/2$/.test(key)).map(([, step]) => step.receipt.id));
        const recoveries = new Set(Object.entries(this.manifest.data.steps).filter(([key]) => /\/check\/4$/.test(key)).map(([, step]) => step.receipt.id));
        const alerts = await this.pages(`${this.root}/alerts`);
        if (alerts.length !== triggers.size || alerts.some(alert => !triggers.has(alert.triggeringHealthCheckResultId)
                || (alert.resolutionHealthCheckResultId && !recoveries.has(alert.resolutionHealthCheckResultId)))) throw Error('Alert evidence differs from manifest');
        for (const step of Object.values(this.manifest.data.steps).filter(step => step.input.kind === 'correlated')) {
            const { lane, cycle, serviceId } = step.input;
            const incident = await this.get(`${this.root}/incidents/${step.receipt.incidentId}`);
            const resolved = this.manifest.data.steps[`${lane}/${cycle}/RESOLVED`];
            const acknowledged = this.manifest.data.steps[`${lane}/${cycle}/ACKNOWLEDGED`];
            const expected = resolved ? ['RESOLVED'] : acknowledged ? ['ACKNOWLEDGED'] : this.manifest.data.complete ? ongoing : ['OPEN'];
            if (incident.organisationId !== this.org || incident.monitoredServiceId !== serviceId || !expected.includes(incident.status)
                || incident.assignedUserId !== null) throw Error('Previously recorded incident state changed; stop before further evaluation');
        }
    }
    async run() {
        await this.reconcile();
        await this.verifyScope();
        await this.verifyOwnedHistory();
        for (const lane of LANES) {
            const key = `service/${lane}`;
            if (!this.manifest.data.steps[key]) {
                const before = await this.get(`${this.root}/monitored-services`);
                await this.manifest.step(key, { kind: 'create', lane, beforeIds: before.map(row => row.id) }, async () => {
                    const created = await this.api('POST', `${this.root}/monitored-services`, serviceBody(lane));
                    this.validateService(created, lane);
                    return { id: created.id };
                });
            }
        }
        const ids = LANES.map(lane => this.manifest.data.steps[`service/${lane}`].receipt.id);
        if (new Set(ids).size !== 5) throw Error('Service IDs must be distinct');
        await this.evaluator.bind(ids);
        for (const lane of LANES) {
            const serviceId = this.manifest.data.steps[`service/${lane}`].receipt.id;
            const cycles = lane === 'lifecycle' ? 17 : 1;
            const rule = await this.get(`${this.root}/monitored-services/${serviceId}/alert-rule`);
            if (!rule.enabled || rule.consecutiveFailures !== 3 || rule.consecutiveRecoveries !== 2 || rule.severity !== 'HIGH') throw Error('Effective rule differs from approved defaults');
            for (let cycle = 0; cycle < cycles; cycle++) {
                for (let position = 0; position < 5; position++) await this.observe(lane, serviceId, cycle, position, position < 3 ? 503 : 200);
                const key = `${lane}/${cycle}/correlated`;
                if (!this.manifest.data.steps[key]) {
                    const trigger = this.manifest.data.steps[`${lane}/${cycle}/check/2`].receipt.id;
                    const recovery = this.manifest.data.steps[`${lane}/${cycle}/check/4`].receipt.id;
                    const alerts = (await this.pages(`${this.root}/monitored-services/${serviceId}/alerts`)).filter(alert => alert.triggeringHealthCheckResultId === trigger);
                    if (alerts.length !== 1 || alerts[0].status !== 'RESOLVED' || alerts[0].resolutionHealthCheckResultId !== recovery) throw Error('Expected one actually recovered alert');
                    const candidates = await this.pages(`${this.root}/incidents?serviceId=${serviceId}`);
                    const matching = [];
                    for (const incident of candidates) {
                        const events = await this.pages(`${this.root}/incidents/${incident.id}/events`);
                        if (events.some(event => event.eventType === 'ALERT_LINKED' && event.sourceAlertId === alerts[0].id)) matching.push(incident);
                    }
                    if (matching.length !== 1 || matching[0].status !== 'OPEN' || matching[0].assignedUserId !== null) throw Error('Expected a new unassigned correlated incident');
                    this.manifest.data.steps[key] = { input: { kind: 'correlated', lane, cycle, serviceId }, receipt: { incidentId: uuid(matching[0].id), alertId: uuid(alerts[0].id) } };
                    this.manifest.save();
                }
                const incidentId = this.manifest.data.steps[key].receipt.incidentId;
                if (lane === 'lifecycle' && cycle < 16) {
                    await this.transition(lane, serviceId, cycle, incidentId, 'ACKNOWLEDGED');
                    await this.transition(lane, serviceId, cycle, incidentId, 'RESOLVED');
                }
            }
            const key = `disable/${lane}`;
            await this.manifest.step(key, { kind: 'disable', lane, serviceId }, async () => {
                const disabled = await this.api('PATCH', `${this.root}/monitored-services/${serviceId}/disable`);
                this.validateService(disabled, lane);
                if (disabled.enabled !== false) throw Error('Fixture service was not disabled');
                return { id: serviceId, enabled: false };
            });
        }
        await this.verifyScope(); await this.verifyOwnedHistory();
        const incidents = await this.pages(`${this.root}/incidents`), alerts = await this.pages(`${this.root}/alerts`);
        const receipts = Object.values(this.manifest.data.steps).filter(step => step.input.kind === 'correlated');
        if (incidents.length !== 21 || alerts.length !== 21 || receipts.length !== 21
            || new Set(receipts.map(step => step.receipt.incidentId)).size !== 21
            || alerts.some(alert => alert.status !== 'RESOLVED' || !receipts.some(step => step.receipt.alertId === alert.id))
            || incidents.some(incident => !receipts.some(step => step.receipt.incidentId === incident.id))) throw Error('Final incident/alert inventory differs from manifest');
        const selection = {};
        for (const lane of LANES) {
            const cycle = lane === 'lifecycle' ? 16 : 0;
            const id = this.manifest.data.steps[`${lane}/${cycle}/correlated`].receipt.incidentId;
            const incident = incidents.find(row => row.id === id);
            if (!ongoing.includes(incident.status) || incident.assignedUserId !== null || (await this.service(incident.monitoredServiceId, lane)).enabled) throw Error('Mutation fixture is not quiet, ongoing and unassigned');
            selection[lane] = id;
        }
        const historical = incidents.filter(row => !Object.values(selection).includes(row.id));
        if (historical.length !== 16 || historical.some(row => row.status !== 'RESOLVED')) throw Error('Historical incident inventory changed');
        if (!this.manifest.data.complete) {
            let eventCount = 0;
            for (const receipt of receipts) {
                const events = await this.pages(`${this.root}/incidents/${receipt.receipt.incidentId}/events`);
                eventCount += events.length;
                for (const type of ['CREATED', 'ALERT_LINKED', 'ALERT_RESOLVED']) {
                    if (events.filter(event => event.eventType === type && event.sourceAlertId === receipt.receipt.alertId).length !== 1) throw Error('Missing immutable correlation evidence');
                }
                if (events.some(event => !['CREATED', 'ALERT_LINKED', 'ALERT_RESOLVED', 'STATUS_CHANGED'].includes(event.eventType)
                        || (event.eventType === 'STATUS_CHANGED' && event.actorUserId !== this.manifest.data.target.ownerId))) throw Error('Unexpected initial audit history');
            }
            if (eventCount !== 95) throw Error('Initial timeline inventory must contain exactly 95 events');
        }
        if (this.manifest.data.selection && !isDeepStrictEqual(this.manifest.data.selection, selection)) throw Error('Fixture selection changed unexpectedly');
        this.manifest.data.selection = selection; this.manifest.data.complete = true; this.manifest.save();
        return selection;
    }
}
