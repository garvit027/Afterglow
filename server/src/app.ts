import express from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { authenticate, authRoutes } from './auth.ts';
import { bookingRoutes, bookTickets } from './bookings.ts';
import { quoteTickets } from './checkout.ts';
import { ApiError } from './errors.ts';
import { eventRoutes } from './events.ts';
import { oauthRoutes } from './oauth.ts';
import type { OAuthProvider } from './oauth.ts';
import { createSimulatedPaymentGateway } from './payment-gateway.ts';
import type { PaymentGateway } from './payment-gateway.ts';
import { createPaymentHold, paymentHoldRoutes } from './payment-holds.ts';
import { refreshPaymentAvailability } from './payment-inventory.ts';

export type AppOptions = {
  db: DatabaseSync;
  jwtSecret: string;
  now?: () => Date;
  oauthProviders?: readonly OAuthProvider[];
  paymentGateway?: PaymentGateway;
};

const handleError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof ApiError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error instanceof SyntaxError && 'type' in error && error.type === 'entity.parse.failed') {
    response.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Request body contains invalid JSON.' } });
    return;
  }
  if (error instanceof Error && 'type' in error && error.type === 'entity.too.large') {
    response.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the size limit.' } });
    return;
  }

  console.error(error);
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } });
};

export function createApp({
  db, jwtSecret, now = () => new Date(), oauthProviders = [], paymentGateway = createSimulatedPaymentGateway(),
}: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '32kb' }));
  app.get('/api/health', (_request, response) => { response.json({ status: 'ok' }); });
  app.use('/api/auth', oauthRoutes(db, jwtSecret, now, oauthProviders), authRoutes(db, jwtSecret));
  const requireUser = authenticate(db, jwtSecret);
  const events = eventRoutes(db, now);
  events.post('/:id/checkout', quoteTickets(db, now));
  events.post('/:id/payment-holds', createPaymentHold(db, now, paymentGateway));
  events.post('/:id/book', bookTickets(db, now, paymentGateway.provider));
  const refreshOnRead: RequestHandler = (request, _response, next) => {
    if (request.method === 'GET' || request.method === 'HEAD') refreshPaymentAvailability(db, now);
    next();
  };
  app.use('/api/events', requireUser, refreshOnRead, events);
  app.use('/api/bookings', requireUser, refreshOnRead, bookingRoutes(db, now));
  app.use('/api/payment-holds', requireUser, paymentHoldRoutes(db, now, paymentGateway));
  app.use('/api', (_request, _response, next) => {
    next(new ApiError(404, 'NOT_FOUND', 'Route not found.'));
  });
  app.use(handleError);
  return app;
}
