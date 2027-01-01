import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createStaticAppServer,
  listenServer,
  parseEnvPort,
  registerGracefulShutdown
} from '../../shared/http.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const host = process.env.HOST || '127.0.0.1';
const port = parseEnvPort('PORT', 4002);
const instance = process.env.INSTANCE_ID || 'workspace-1';

const server = createStaticAppServer({
  service: 'workspace',
  rootDir: __dirname,
  port,
  instance,
  spaFallback: true
});

registerGracefulShutdown(server);
await listenServer(server, { host, port, service: 'workspace', instance });
console.log(`[workspace] ${instance} listening on http://${host}:${port} (SPA fallback enabled)`);
