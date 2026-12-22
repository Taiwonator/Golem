import { createApp, readConfig } from './app.js';

const config = readConfig();
const app = createApp(config);
const listener = app.listen(config.port, config.host, () => {
  console.log(`GOLEM MCP listening on ${config.host}:${config.port}; endpoint /mcp`);
  console.log('Clerk OAuth required. PR creation requires server GitHub configuration; S3 uploads are not implemented.');
});

listener.on('error', (error) => {
  console.error(`GOLEM MCP could not start (${error.code || 'unknown error'}).`);
  process.exitCode = 1;
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => {
    listener.closeAllConnections();
    process.exitCode = 1;
  }, 5000);
  deadline.unref();
  listener.close(() => { clearTimeout(deadline); });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
