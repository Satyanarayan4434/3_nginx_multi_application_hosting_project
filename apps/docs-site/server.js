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
const port = parseEnvPort('PORT', 4001);
const instance = process.env.INSTANCE_ID || 'docs-1';

const server = createStaticAppServer({
  service: 'docs-site',
  rootDir: __dirname,
  port,
  instance,
  spaFallback: false
});

registerGracefulShutdown(server);
await listenServer(server, { host, port, service: 'docs-site', instance });
console.log(`[docs-site] ${instance} listening on http://${host}:${port}`);
