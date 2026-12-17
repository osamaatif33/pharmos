import { createApp } from './app';
import { env } from './lib/env';
import { prisma } from './db';

const app = createApp();
const server = app.listen(env.port, () => {
  console.log(`[pharmos] listening on :${env.port} (${env.nodeEnv})`);
});

async function shutdown(signal: string) {
  console.log(`[pharmos] ${signal} received, shutting down`);
  server.close(async () => { await prisma.$disconnect(); process.exit(0); });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
