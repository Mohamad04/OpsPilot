// Test-only transport: no HTTP client, environment loading, credentials or live CLI invocation.
// Every API/check is serviced by the parent test's MockMvc and Testcontainers pipeline.
import { createInterface } from 'node:readline';
import { Manifest } from '../../../../frontend/tools/e2e-fixtures/manifest.mjs';
import { Provisioner } from '../../../../frontend/tools/e2e-fixtures/provision.mjs';

const messages = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const initial = JSON.parse((await messages.next()).value);
const request = async message => {
    console.log(JSON.stringify(message));
    const response = JSON.parse((await messages.next()).value);
    if (!response.ok) throw Error('Disposable bridge operation failed');
    return response.body;
};
try {
    const manifest = new Manifest(initial.path, initial.target);
    const api = (method, path, body) => request({ kind: 'api', method, path, body });
    const evaluator = { bind: serviceIds => request({ kind: 'bind', serviceIds }),
        check: (serviceId, httpStatusCode, previousResultId) => request({ kind: 'check', serviceId, httpStatusCode, previousResultId }) };
    const selection = await new Provisioner(manifest, api, evaluator).run();
    console.log(JSON.stringify({ kind: 'complete', selection }));
} catch { console.log(JSON.stringify({ kind: 'failed' })); process.exitCode = 1; }
process.stdin.destroy();
