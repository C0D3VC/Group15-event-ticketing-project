import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  AUTH_SECRET,
  DATABASE_PATH,
  DATABASE_TARGET,
  PORT,
  TICKET_SECRET,
} from './config.js';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { normalizeClock } from './lib/clock.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createRateLimiter } from './lib/rateLimit.js';
import { assertTicketSecret } from './lib/ticketToken.js';
import { createPostgresRepository } from './repositories/postgres.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createCheckinService } from './services/checkinService.js';
import { createEventService } from './services/eventService.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';

function createRepositoryForTarget(target) {
  if (
    typeof target === 'string' &&
    (target.startsWith('postgres://') || target.startsWith('postgresql://'))
  ) {
    return createPostgresRepository({ path: target });
  }
  return createSqliteRepository({ path: target });
}

export function createTicketingServer({
  repository = createRepositoryForTarget(DATABASE_TARGET),
  paymentGateway = createMockPaymentGateway(),
  authSecret = AUTH_SECRET ?? randomBytes(32).toString('hex'),
  ticketSecret = TICKET_SECRET ?? randomBytes(32).toString('hex'),
  clock,
  holdDurationMs,
  offerDurationMs,
  loginRateLimit = { maxAttempts: 10, windowMs: 60_000 },
  checkinRateLimit = { maxAttempts: 30, windowMs: 60_000 },
} = {}) {
  assertTicketSecret(ticketSecret, authSecret);
  const time = normalizeClock(clock);
  const nowMs = () => time.nowMs();

  const seatService = createSeatService({
    repository,
    clock: time,
    offerDurationMs,
  });
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    seatService,
    ticketSecret,
    authSecret,
    clock: time,
    holdDurationMs,
  });
  const waitlistService = createWaitlistService({
    repository,
    seatService,
    clock: time,
    holdDurationMs,
  });
  const checkinService = createCheckinService({
    repository,
    ticketSecret,
    authSecret,
    clock: time,
  });
  const authService = createAuthService({ repository, authSecret, now: nowMs });
  const maintenance = createMaintenanceJob({
    repository,
    seatService,
    clock: time,
    holdDurationMs,
  });

  const loginLimiter = loginRateLimit
    ? createRateLimiter({ ...loginRateLimit, clock: time })
    : undefined;
  const checkinLimiter = checkinRateLimit
    ? createRateLimiter({ ...checkinRateLimit, clock: time })
    : undefined;

  const router = registerApiRoutes(new Router(), {
    eventService,
    bookingService,
    waitlistService,
    checkinService,
    authService,
    authSecret,
    loginLimiter,
    checkinLimiter,
    now: nowMs,
  });
  const server = createAppServer({ router });
  server.maintenance = maintenance;
  return server;
}

export function startServer(
  port = PORT,
  databaseTarget = DATABASE_TARGET || DATABASE_PATH,
) {
  if (
    process.env.NODE_ENV === 'production' &&
    (!AUTH_SECRET || !TICKET_SECRET)
  ) {
    throw new Error(
      'AUTH_SECRET and TICKET_SECRET must both be set in production',
    );
  }
  const repository = createRepositoryForTarget(databaseTarget);
  const server = createTicketingServer({ repository });
  const stopMaintenance = server.maintenance.start();
  server.on('close', () => {
    stopMaintenance();
    repository.close();
  });
  const listen = () => {
    server.listen(port, () => {
      const storageLabel =
        typeof databaseTarget === 'string' &&
        (databaseTarget.startsWith('postgres://') || databaseTarget.startsWith('postgresql://'))
          ? 'Render PostgreSQL'
          : databaseTarget;
      console.log(`Event ticketing server listening on port ${port}`);
      console.log(`Data is stored in ${storageLabel}`);
      if (!AUTH_SECRET)
        console.log(
          'AUTH_SECRET is not set: logins end when the server restarts.',
        );
      if (!TICKET_SECRET)
        console.log(
          'TICKET_SECRET is not set: QR tickets reset when the server restarts.',
        );
    });
  };

  // PostgreSQL creates/upgrades its tables before the HTTP server starts.
  // SQLite has no asynchronous startup step.
  if (repository.ready) {
    repository.ready.then(listen).catch(async (error) => {
      console.error('Database startup failed:', error.message);
      try {
        await repository.close();
      } finally {
        process.exitCode = 1;
      }
    });
  } else {
    listen();
  }

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startServer();
}
