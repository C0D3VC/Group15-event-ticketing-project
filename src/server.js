import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { AUTH_SECRET, DATABASE_PATH, PORT } from './config.js';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { normalizeClock } from './lib/clock.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createEventService } from './services/eventService.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';

// The one place where the layers are wired together. Tests call this too, and
// can pass in their own repository, payment gateway, or controllable clock.
export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  authSecret = AUTH_SECRET ?? randomBytes(32).toString('hex'),
  clock,
  holdDurationMs,
  offerDurationMs,
} = {}) {
  const time = normalizeClock(clock);
  const nowMs = () => time.nowMs();
  const seatService = createSeatService({ repository, clock: time, offerDurationMs });
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    seatService,
    clock: time,
    holdDurationMs,
  });
  const waitlistService = createWaitlistService({
    repository,
    seatService,
    clock: time,
    holdDurationMs,
  });
  const authService = createAuthService({ repository, authSecret, now: nowMs });
  const maintenance = createMaintenanceJob({ repository, seatService, clock: time, holdDurationMs });

  const router = registerApiRoutes(new Router(), {
    eventService,
    bookingService,
    waitlistService,
    authService,
    authSecret,
    now: nowMs,
  });
  const server = createAppServer({ router });
  server.maintenance = maintenance;
  return server;
}

// The real server keeps its data in a SQLite file, so it survives a restart,
// and runs the maintenance job periodically to expire unpaid holds and lapsed offers.
export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
  const stopMaintenance = server.maintenance.start();
  server.on('close', () => {
    stopMaintenance();
    repository.close();
  });
  server.listen(port, () => {
    console.log(`Event ticketing server listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
    if (!AUTH_SECRET) console.log('AUTH_SECRET is not set: logins end when the server restarts.');
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
