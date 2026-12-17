import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';
import { env } from './lib/env';
import { errorHandler, notFoundHandler } from './middleware/error';
import { authRouter } from './routes/auth';
import { catalogRouter } from './routes/catalog';
import { inventoryRouter } from './routes/inventory';
import { patientsRouter } from './routes/patients';
import { doctorsRouter, prescriptionsRouter } from './routes/prescriptions';
import { salesRouter } from './routes/sales';
import { controlledRouter } from './routes/controlled';
import { purchasingRouter } from './routes/purchasing';
import { reportsRouter } from './routes/reports';
import { notificationsRouter } from './routes/notifications';
import { adminRouter, metaRouter } from './routes/admin';
import { insuranceRouter } from './routes/insurance';
import { openapiDocument } from './openapi';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(cors({ origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(','), credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  if (!env.isTest) app.use(morgan(env.nodeEnv === 'production' ? 'combined' : 'dev'));

  const api = express.Router();
  api.get('/openapi.json', (_req, res) => res.json(openapiDocument));
  api.use('/meta', metaRouter);
  api.use('/auth', authRouter);
  api.use('/admin', adminRouter);
  api.use('/catalog', catalogRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/patients', patientsRouter);
  api.use('/prescriptions', prescriptionsRouter);
  api.use('/doctors', doctorsRouter);
  api.use('/sales', salesRouter);
  api.use('/controlled', controlledRouter);
  api.use('/purchasing', purchasingRouter);
  api.use('/reports', reportsRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/insurance', insuranceRouter);
  api.use('/', adminRouter);
  app.use('/api/v1', api);

  // Serve the built SPA when present (production single-service deployment).
  const webDist = path.resolve(process.cwd(), 'web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { maxAge: '1h', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  return app;
}
