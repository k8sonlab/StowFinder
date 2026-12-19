import dotenv from 'dotenv';
import { initializeDatabase, closeDatabase } from './db.js';
import { runMigrations } from './migrations/run.js';
import { createApp } from './app.js';

dotenv.config();

const app = createApp();
const port = process.env.PORT || 3000;

let server;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}, shutting down...`);
  // Kubernetes allows 30s by default; give up slightly earlier.
  const forceExit = setTimeout(() => {
    console.error('Shutdown timed out, forcing exit');
    process.exit(1);
  }, 25000);
  forceExit.unref();
  try {
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      });
    }
    await closeDatabase();
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error);
    process.exit(1);
  }
}

// Initialize database and start server
async function start() {
  try {
    await initializeDatabase();
    await runMigrations();
    server = app.listen(port, () => {
      console.log(`StowFinder API listening on port ${port}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Kubernetes sends SIGTERM; SIGINT covers Ctrl+C in development
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
