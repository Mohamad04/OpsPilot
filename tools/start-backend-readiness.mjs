import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { execFileSync, spawn } from 'node:child_process';
import { createConnection } from 'node:net';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.length === 3 && process.argv[2] === '--check';
const start = process.argv.length === 3 && process.argv[2] === '--start';
const maven = 'C:/Users/moham/.m2/wrapper/dists/apache-maven-3.9.16/0daed3be3ebd1c706f0e69e8b07c6b73f5cc4ea3dfce72a8d0ec2e849ca2ddb0/bin/mvn.cmd';
const run = (exe, args, extra = {}) => execFileSync(exe, args, { cwd: root, encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'], ...extra }).trim();
function refuse(reason) { console.error(`Startup refused: ${reason}`); process.exitCode = 1; }
function checksum(file) {
  let crc = 0xffffffff;
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of text.split(/\r\n|\n|\r/)) for (const byte of Buffer.from(line)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) | 0;
}
function sql(statement) {
  return run('docker', ['exec', '-i', 'opspilot-postgres-1', 'sh', '-c', 'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -X -qAt -h 127.0.0.1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'], {
    input: `BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; ${statement} COMMIT;`,
  });
}
try {
  if (!checkOnly && !start) { refuse('use --check, or --start only after explicit startup approval.'); }
  else if (run('git', ['branch', '--show-current']) !== 'main') { refuse('this plan was reviewed for the current local main branch.'); }
  else {
    const config = parseEnv(readFileSync(resolve(root, 'infrastructure/.env'), 'utf8'));
    if (!['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'].every(key => config[key]) || !/^[a-zA-Z0-9_-]+$/.test(config.POSTGRES_DB)) throw Error();
    const container = JSON.parse(run('docker', ['inspect', 'opspilot-postgres-1']))[0];
    const live = Object.fromEntries(container.Config.Env.map(value => { const i = value.indexOf('='); return [value.slice(0, i), value.slice(i + 1)]; }));
    if (!container.State.Running || !['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'].every(key => live[key] === config[key])
      || !container.NetworkSettings.Ports['5432/tcp']?.some(port => port.HostPort === '5432')) throw Error();
    const directory = resolve(root, 'backend/src/main/resources/db/migration');
    const scripts = readdirSync(directory).filter(name => /^V\d+__.*\.sql$/.test(name)).sort((a, b) => Number(a.match(/^V(\d+)/)[1]) - Number(b.match(/^V(\d+)/)[1]));
    if (scripts.length !== 13 || scripts.some((name, index) => Number(name.match(/^V(\d+)/)[1]) !== index + 1)) throw Error();
    if (sql("SELECT to_regclass('public.flyway_schema_history') IS NOT NULL;") !== 't') {
      refuse('the configured database has no public.flyway_schema_history. Do not initialise or restore data without separate approval.');
    } else {
      const rows = JSON.parse(sql("SELECT coalesce(json_agg(json_build_object('version',version,'script',script,'checksum',checksum,'success',success) ORDER BY installed_rank),'[]'::json) FROM public.flyway_schema_history;"));
      if (rows.length !== 13 || rows.some((row, i) => row.version !== String(i + 1) || row.success !== true || row.script !== scripts[i] || row.checksum !== checksum(resolve(directory, scripts[i])))) {
        refuse('Flyway history must contain exactly successful V1–V13 with matching scripts/checksums; no migration or repair was attempted.');
      } else if (!existsSync(maven)) { refuse('the reviewed cached Maven executable is unavailable.'); }
      else {
        console.log('Read-only preflight passed: current main; matching local database; successful matching V1–V13.');
        if (checkOnly) console.log('Check only: no backend or scheduler started.');
        else {
          const occupied = await new Promise(resolvePort => {
            const socket = createConnection({ host: '127.0.0.1', port: 8080 });
            socket.setTimeout(1000);
            socket.once('connect', () => { socket.destroy(); resolvePort(true); });
            socket.once('error', () => resolvePort(false));
            socket.once('timeout', () => { socket.destroy(); resolvePort(true); });
          });
          if (occupied) { refuse('port 8080 is occupied or could not be checked safely.'); }
          else {
            const env = { ...process.env, DB_URL: `jdbc:postgresql://localhost:5432/${config.POSTGRES_DB}`, DB_USERNAME: config.POSTGRES_USER, DB_PASSWORD: config.POSTGRES_PASSWORD,
              FRONTEND_URL: 'http://localhost:5173', KEYCLOAK_ISSUER_URI: 'http://localhost:8082/realms/opspilot', KEYCLOAK_API_AUDIENCE: 'opspilot-backend', MONITORING_ENABLED: 'false' };
            env.SPRING_APPLICATION_JSON = JSON.stringify({ 'spring.datasource.url': env.DB_URL, 'spring.datasource.username': env.DB_USERNAME, 'spring.datasource.password': env.DB_PASSWORD,
              'app.frontend-url': env.FRONTEND_URL, 'spring.security.oauth2.resourceserver.jwt.issuer-uri': env.KEYCLOAK_ISSUER_URI, 'spring.security.oauth2.resourceserver.jwt.audiences': env.KEYCLOAK_API_AUDIENCE });
            // Static command only. Credentials travel through the child environment.
            const command = `"${maven}" -o "-Dmaven.repo.local=C:/Users/moham/.m2/repository" "-Duser.home=C:/Users/moham" "-Dspring-boot.run.arguments=--server.address=127.0.0.1 --server.port=8080 --opspilot.monitoring.enabled=false --spring.flyway.target=13 --spring.flyway.clean-disabled=true --spring.jpa.hibernate.ddl-auto=validate --spring.sql.init.mode=never" spring-boot:run`;
            console.log('Starting backend on 127.0.0.1:8080 with monitoring disabled for this process; security and Flyway validation remain enabled.');
            const child = spawn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], { cwd: resolve(root, 'backend'), env, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: true });
            child.once('error', () => { console.error('Backend process could not be launched.'); process.exitCode = 1; });
            child.once('exit', code => { process.exitCode = code ?? 1; });
          }
        }
      }
    }
  }
} catch { refuse('read-only preflight could not be completed. No credentials or raw database diagnostics are printed.'); }
