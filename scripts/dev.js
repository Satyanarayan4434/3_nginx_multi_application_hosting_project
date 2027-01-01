import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const withReplicas = process.argv.includes('--replicas');
const host = process.env.HOST || '127.0.0.1';

const services = [
  { name: 'portal', entry: 'apps/portal/server.js', port: process.env.PORTAL_PORT || '4000', instance: 'portal-1' },
  { name: 'docs-site', entry: 'apps/docs-site/server.js', port: process.env.DOCS_PORT || '4001', instance: 'docs-1' },
  { name: 'workspace', entry: 'apps/workspace/server.js', port: process.env.WORKSPACE_PORT || '4002', instance: 'workspace-1' },
  { name: 'api-1', entry: 'apps/api/server.js', port: process.env.API_PORT || '4003', instance: 'api-1' }
];

if (withReplicas) {
  services.push({
    name: 'api-2',
    entry: 'apps/api/server.js',
    port: process.env.API_REPLICA_PORT || '4004',
    instance: 'api-2'
  });
}

const children = [];
let shuttingDown = false;

function stopAll(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(exitCode), 300).unref();
}

for (const svc of services) {
  const child = spawn(process.execPath, [path.join(rootDir, svc.entry)], {
    env: {
      ...process.env,
      HOST: host,
      PORT: String(svc.port),
      INSTANCE_ID: svc.instance
    },
    stdio: 'inherit'
  });
  child.on('exit', (code, signal) => {
    if (!shuttingDown && (code !== 0 || signal)) {
      console.error(`[dev] ${svc.name} exited unexpectedly (code=${code}, signal=${signal}). Stopping all services.`);
      stopAll(1);
    }
  });
  children.push(child);
}

console.log('');
console.log('Hostgrid developer suite starting:');
for (const svc of services) {
  console.log(`  - ${svc.name.padEnd(10)} http://${host}:${svc.port}`);
}
if (!withReplicas) {
  console.log('  (Tip: run `npm run dev:replicas` to also launch api-2 on :4004 for load-balancing practice.)');
}
console.log('Press Ctrl+C to stop all services.');
console.log('');

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
