export const APPROVAL = 'PROVISION_OPSPILOT_ALPHA_21_V1';
export const ALPHA = '1bed9132-041e-4ccc-b39c-b8812dd8208f';
export const BETA = 'c98e88a0-a767-4daa-b67a-7ec96efd67e2';
export const OWNER = 'e5811a46-3e51-4212-8705-86e93a5e22f6';
export const ENGINEER = '2248e78d-e7cd-4027-ab1c-9113d0deb719';
export const VIEWER = '708ba944-35df-4782-971d-9964ea4e2b3a';
export const API = 'http://127.0.0.1:8080';
export const BASE = 'http://127.0.0.1:8765';
export const LANES = ['lifecycle', 'conflict', 'owner-assignment', 'comment', 'engineer-claim'];
export const uuid = value => {
    if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw Error('Expected actual canonical resource UUID');
    return value;
};
export const serviceBody = lane => {
    if (!LANES.includes(lane)) throw Error('Unknown fixture lane');
    return { name: `opspilot-e2e-p4e-v1-${lane}`, serviceType: 'HTTP', environment: 'TEST',
        baseUrl: BASE, healthEndpoint: '/health', owner: 'OpsPilot E2E' };
};
export function validateTarget(target) {
    if (target?.version !== 1 || target.apiOrigin !== API || target.organisationId !== ALPHA || target.betaId !== BETA
        || target.ownerId !== OWNER || target.engineerId !== ENGINEER || target.viewerId !== VIEWER || target.jdbcUrl !== 'jdbc:postgresql://127.0.0.1:5432/opspilot'
        || target.container !== 'opspilot-postgres-1' || target.volume !== 'opspilot_postgres_data'
        || !/^[0-9]{10,20}$/.test(target.systemIdentifier) || !Number.isSafeInteger(target.backendPid) || target.backendPid < 1) {
        throw Error('Approval target does not match the reviewed local environment');
    }
    return target;
}
export const inventory = Object.freeze({ services: 5, healthCheckResults: 105, alerts: 21, incidents: 21,
    historicalResolved: 16, ongoingOpen: 5, incidentEvents: 95, storedAlertRules: 0,
    lifecyclePatches: 32, serviceDisablePatches: 5, betaFixtures: 0, assignments: 0, comments: 0 });
