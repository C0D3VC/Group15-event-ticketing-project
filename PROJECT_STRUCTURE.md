# Group15 project structure and cleanup

## Main application (Render deployment)

- `src/` — Node.js API, services, database connections and repositories.
- `public/` — the HTML/CSS/JavaScript website served by the Node.js application.
- `data/ticketing.db` — one local SQLite database copy for local development only. It is ignored by Git; Render uses PostgreSQL through `DATABASE_URL`.
- `scripts/` — seed, demo, benchmark and maintenance scripts.
- `test/` — automated tests.
- `docs/` — project documentation and API examples.

## Separate React frontend

- `event-ui/` — a separate Vite/React frontend with its own `package.json` and lockfile.
- Its README describes running it separately against the root Node API.
- The root Node server serves `public/`; the React app is not automatically built or served by the current root `npm start` command.

## File hygiene

- Keep only one canonical copy of each source file. Do not keep filenames such as `index (2).html` or `server (3).js`.
- Keep `.env` local and never commit it. Use `.env.example` as the safe template.
- Do not commit `node_modules/`, build output, or local SQLite database files.
- The root project uses `package-lock.json`; use npm commands at the root (`npm ci`, `npm test`). The React app has its own lockfile and should be installed separately from `event-ui/`.

## Premium UI

The premium black-and-gold versions have been placed at their real, canonical paths under `public/`:
`index.html`, `event.html`, `login.html`, `tickets.html`, `organizer.html`, `checkin.html`, `css/styles.css`, `js/pages/home.js`, and `js/ui.js`.
