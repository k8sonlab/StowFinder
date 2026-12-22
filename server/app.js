import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bodyParser from 'body-parser';
import { accessLog } from './utils/logging.js';
import { auditLog } from './utils/audit.js';
import { errorHandler } from './utils/httpErrors.js';

import categoryRoutes from './routes/categories.js';
import fieldRoutes from './routes/fields.js';
import entryRoutes from './routes/entries.js';
import storageRoutes from './routes/locations.js';
import containerTypeRoutes from './routes/containerTypes.js';
import healthRoutes from './routes/health.js';
import backupRoutes from './routes/backup.js';
import photoRoutes from './routes/photos.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import oidcRoutes from './routes/oidc.js';
import settingsRoutes from './routes/settings.js';
import { authenticate, authorize } from './utils/auth.js';

// Origins (comma separated) that other websites may call this API from. Empty by default:
// the web app is served from the same origin as the API, so no cross-origin access is needed.
export function corsOriginsFromEnv(value = process.env.CORS_ORIGINS) {
  return String(value || '').split(',').map((origin) => origin.trim()).filter(Boolean);
}

export function createApp() {
  const app = express();

  // Middleware
  app.use(accessLog);
  app.use(auditLog);
  app.use(helmet());
  const origins = corsOriginsFromEnv();
  if (origins.length) app.use(cors({ origin: origins }));
  // CSV imports send the whole file as JSON text, so they get a larger limit than the rest of the API
  app.use('/api/categories/:id/import', bodyParser.json({ limit: '6mb' }));
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));

  // Health check
  app.use('/healthz', healthRoutes);
  app.get('/api/health', (req, res) => {
    res.json({ status: 'OK', message: 'StowFinder API is running' });
  });

  // Who is asking, and are they allowed? (the health checks and sign-in routes stay open)
  app.use('/api', authenticate, authorize);

  // Routes
  app.use('/api/categories', categoryRoutes);
  app.use('/api/fields', fieldRoutes);
  app.use('/api/entries', entryRoutes);
  app.use('/api/locations', storageRoutes);
  app.use('/api/container-types', containerTypeRoutes);
  app.use('/api/backup', backupRoutes);
  app.use('/api/photos', photoRoutes);
  app.use('/api/auth/oidc', oidcRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/settings', settingsRoutes);

  // Error handling middleware
  app.use(errorHandler);
  return app;
}
