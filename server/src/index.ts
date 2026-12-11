import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApp } from './app.ts';
import { googleOAuthSettings, openConfiguredDatabase, razorpaySettings, serverSettings } from './config.ts';
import { createGoogleOAuth } from './google-oauth.ts';
import { createRazorpayPaymentGateway, createSimulatedPaymentGateway } from './payment-gateway.ts';

const { jwtSecret, host, port } = serverSettings();
const googleOAuth = googleOAuthSettings();
const razorpay = razorpaySettings();
const db = openConfiguredDatabase();
const oauthProviders = googleOAuth ? [createGoogleOAuth(googleOAuth)] : [];
const paymentGateway = razorpay ? createRazorpayPaymentGateway(razorpay) : createSimulatedPaymentGateway();
const app = createApp({ db, jwtSecret, oauthProviders, paymentGateway });

const frontend = fileURLToPath(new URL('../../web/dist', import.meta.url));
const index = join(frontend, 'index.html');
if (existsSync(index)) {
  app.use(express.static(frontend));
  app.get('/{*path}', (request, response, next) => {
    if (!request.accepts('html')) {
      next();
      return;
    }
    response.sendFile(index);
  });
}

const server = app.listen(port, host, () => {
  console.log(`Afterglow listening on ${host}:${port}`);
});

server.once('error', (error) => {
  console.error(error);
  db.close();
  process.exitCode = 1;
});

function shutdown() {
  server.close(() => db.close());
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
