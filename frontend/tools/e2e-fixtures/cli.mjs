import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline';
import { Manifest, exclusiveLock } from './manifest.mjs';
import { APPROVAL, API, inventory, validateTarget, uuid } from './plan.mjs';
import { Provisioner } from './provision.mjs';
import { authenticate } from './authenticate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const argv = process.argv.slice(2);
const option = name => {
    const index = argv.indexOf(name);
    if (index < 0 || !argv[index + 1] || argv[index + 1].startsWith('--')) throw Error('Missing option');
    return argv[index + 1];
};
const run = (command, args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', timeout: 20000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const localState = resolve(root, '.opspilot-e2e');

function verifyInfrastructure(target, config) {
    const container = JSON.parse(run('docker', ['inspect', target.container]))[0];
    const env = Object.fromEntries(container.Config.Env.map(entry => { const split = entry.indexOf('='); return [entry.slice(0, split), entry.slice(split + 1)]; }));
    if (!container.State.Running || !container.Mounts.some(mount => mount.Name === target.volume && mount.Destination === '/var/lib/postgresql')
        || !container.NetworkSettings.Ports['5432/tcp']?.some(port => port.HostPort === '5432')
        || config.POSTGRES_DB !== 'opspilot' || !['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'].every(key => config[key] && env[key] === config[key])) throw Error('Database container/configuration mismatch');
    // This local readiness workflow is Windows-specific. Never accept an operator assertion alone.
    if (process.platform !== 'win32') throw Error('Live launcher requires the reviewed Windows process check');
    const status = JSON.parse(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${target.backendPid}'; $l=Get-NetTCPConnection -State Listen -LocalPort 8080; [pscustomobject]@{valid=($p.Name -eq 'java.exe' -and $p.CommandLine -match 'opspilot.monitoring.enabled=false' -and $l.OwningProcess -contains ${target.backendPid})}|ConvertTo-Json -Compress`]));
    if (status.valid !== true) throw Error('Readiness backend or disabled scheduler could not be verified');
    run(process.execPath, [resolve(root, 'tools/start-backend-readiness.mjs'), '--check']);
}

class Harness {
    constructor() {
        const classpath = readFileSync(resolve(root, 'backend/target/e2e-harness-classpath.txt'), 'utf8').trim();
        if (!classpath || !classpath.includes('test-classes')) throw Error('Run the backend tests to prepare the test-only classpath');
        this.child = spawn('java', ['-cp', classpath, 'com.opspilot.backend.e2e.FixtureHarness'], {
            cwd: resolve(root, 'backend'), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
            // The harness has explicit configuration. Do not inherit JVM agents/options from the shell.
            env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, JAVA_HOME: process.env.JAVA_HOME },
        });
        this.queue = [];
        this.child.stderr.on('data', () => {});
        createInterface({ input: this.child.stdout }).on('line', line => {
            const item = this.queue.shift();
            if (!item) { this.child.kill(); return; }
            try { const response = JSON.parse(line); if (!response.ok) throw Error(); item.resolve(response); }
            catch { item.reject(Error('Evaluator stopped; inspect the pending manifest operation without replay')); }
        });
        const stopped = () => { for (const item of this.queue.splice(0)) item.reject(Error('Evaluator process stopped')); };
        this.child.on('error', stopped); this.child.on('exit', stopped);
        this.child.stdin.on('error', stopped);
    }
    async send(message) {
        return new Promise((resolveMessage, reject) => {
            const timer = setTimeout(() => { this.child.kill(); reject(Error('Evaluator timed out; reconcile without replay')); }, 60000);
            this.queue.push({ resolve: result => { clearTimeout(timer); resolveMessage(result); }, reject: failure => { clearTimeout(timer); reject(failure); } });
            this.child.stdin.write(JSON.stringify(message) + '\n');
        });
    }
    async close() {
        this.child.stdin.end();
        if (this.child.exitCode !== null) return;
        await new Promise(done => {
            const timer = setTimeout(() => { this.child.kill(); done(); }, 5000);
            this.child.once('exit', () => { clearTimeout(timer); done(); });
        });
    }
}

let unlock, browser, harness;
try {
    const flags = new Set(['--execute', '--approval', '--target', '--recover-service', '--confirm-owned-resource']);
    for (let index = 0; index < argv.length; index++) {
        if (!flags.has(argv[index])) throw Error('Unknown argument');
        if (['--approval', '--target', '--recover-service'].includes(argv[index])) index++;
    }
    if (!argv.includes('--execute')) {
        console.log(JSON.stringify({ mode: 'dry-run', inventory, writesExecuted: false,
            approvalRequired: APPROVAL, targetTemplate: 'tools/e2e-fixtures-target.example.json' }, null, 2));
    } else {
        if (option('--approval') !== APPROVAL) throw Error('Explicit fixture approval required');
        const targetPath = realpathSync(resolve(option('--target')));
        if (dirname(targetPath) !== localState) throw Error('Live target must be in the ignored .opspilot-e2e directory');
        const target = validateTarget(JSON.parse(readFileSync(targetPath, 'utf8')));
        unlock = exclusiveLock(resolve(localState, 'provision.lock'));
        const database = parseEnv(readFileSync(resolve(root, 'infrastructure/.env'), 'utf8'));
        verifyInfrastructure(target, database);
        const local = parseEnv(readFileSync(resolve(root, 'frontend/.env.e2e.local'), 'utf8'));
        if (local.E2E_USERNAME !== 'opspilot-e2e-owner' || !local.E2E_PASSWORD
            || local.E2E_ORGANISATION_ID !== target.organisationId || local.E2E_SECOND_ORGANISATION_ID !== target.betaId
            || ['E2E_ALLOW_WRITES', 'E2E_DATA_IS_DEMO', 'E2E_SCREENSHOTS'].some(key => !['0', 'false', 'disabled', ''].includes(local[key] ?? ''))) throw Error('Dedicated configuration or consent boundary changed');
        process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(root, 'frontend/.playwright-browsers');
        process.env.DEBUG = ''; process.env.PWDEBUG = '';
        for (const key of Object.keys(process.env)) if (key.startsWith('PW_TEST_CONNECT_') || key === 'PW_TEST_REUSE_CONTEXT') delete process.env[key];
        const { chromium } = await import('@playwright/test');
        browser = await chromium.launch({ headless: true });
        let identity;
        const token = async () => {
            if (!identity || identity.expiresAt < Date.now() + 60000) identity = await authenticate(browser, 'http://localhost:8082', 'http://localhost:5173', local.E2E_USERNAME, local.E2E_PASSWORD);
            return identity.token;
        };
        await token();
        const api = async (method, path, body) => {
            const scoped = `/api/organisations/${target.organisationId}`;
            if (!path.startsWith('/api/organisations/') || path.includes('..')
                || (method !== 'GET' && !(method === 'POST' && path === `${scoped}/monitored-services`)
                    && !(method === 'PATCH' && new RegExp(`^${scoped}/(?:monitored-services/[0-9a-f-]{36}/disable|incidents/[0-9a-f-]{36}/status)$`).test(path)))) throw Error('Unsupported fixture API operation');
            const response = await fetch(API + path, { method, redirect: 'error', signal: AbortSignal.timeout(10000),
                headers: { Authorization: `Bearer ${await token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
                ...(body ? { body: JSON.stringify(body) } : {}) });
            if (!response.ok) throw Error('Fixture API request failed; reconcile any pending write');
            return response.json();
        };
        const manifest = new Manifest(resolve(localState, 'manifest.json'), target);
        const evaluator = {
            bind: async serviceIds => harness.send({ operation: 'bind', serviceIds, token: await token() }),
            check: async (serviceId, httpStatusCode, previousResultId) => (await harness.send({ operation: 'check', serviceId, httpStatusCode, previousResultId, token: await token() })).result,
        };
        harness = new Harness();
        await harness.send({ ...target, approval: APPROVAL, monitoringDisabledConfirmed: true, databaseUser: database.POSTGRES_USER, databasePassword: database.POSTGRES_PASSWORD, token: await token() });
        const provisioner = new Provisioner(manifest, api, evaluator);
        if (argv.includes('--recover-service')) {
            await provisioner.recoverCreation(uuid(option('--recover-service')), argv.includes('--confirm-owned-resource'));
            console.log('Owned service receipt recovered. No API creation or evaluation executed. Rerun normal approved provisioning separately.');
        } else {
            const selection = await provisioner.run();
            console.log(JSON.stringify({ complete: true, selection, environmentFileChanged: false }, null, 2));
        }
    }
} catch {
    console.error('Fixture operation refused or stopped. No secrets are printed. Preserve the manifest and locks; follow the documented recovery procedure.');
    process.exitCode = 1;
} finally {
    // Cleanup must not expose a raw browser/process error or prevent other owned resources closing.
    try { if (harness) await harness.close(); } catch { process.exitCode = 1; }
    try { if (browser) await browser.close(); } catch { process.exitCode = 1; }
    try { if (unlock) unlock(); } catch { process.exitCode = 1; }
}
