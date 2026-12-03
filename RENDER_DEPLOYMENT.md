# Deploy this project on Render with PostgreSQL

This project uses SQLite for local development and PostgreSQL when `DATABASE_URL`
is set. Render's free web service filesystem is ephemeral, so do not use the
local SQLite file as the deployed database.

## 1. Confirm your Render database

1. Open the Render Dashboard and select your existing PostgreSQL database.
2. Confirm it is **Available** and note its region.
3. Open **Connect** and copy the **Internal Database URL**.
4. Make sure your Web Service is in the same Render region as the database.

Use the internal URL for a Render-hosted service in the same region. Do not put
the database password in source code, GitHub, or this document.

## 2. Set Web Service environment variables

Open **Web Service → Environment → Environment Variables** and set:

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | The database's Internal Database URL |
| `PGSSL` | `false` for the Internal Database URL |
| `AUTH_SECRET` | A new random 64-character hex secret |
| `TICKET_SECRET` | A different new random 64-character hex secret |

Generate each secret separately:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Do not set `DATABASE_PATH` on Render. `DATABASE_URL` selects PostgreSQL.
Render provides `PORT` automatically; the app listens on that value.

If you connect from outside Render using the External Database URL, use its
TLS-enabled URL and set `PGSSL=true`. For the Render Internal Database URL,
leave `PGSSL=false` unless you explicitly configured TLS.

## 3. Build and start commands

Use these settings in the Render Web Service:

- **Build Command:** `npm ci`
- **Start Command:** `npm start`
- **Runtime:** Node

The project requires Node.js 22.13 or newer. `npm start` loads a local `.env`
file if present, but Render environment variables are supplied by the dashboard.

## 4. Deploy

1. Commit and push the corrected project to your GitHub repository.
2. In Render, open the Web Service and select **Manual Deploy → Deploy latest commit**.
3. Watch the logs. The app applies the PostgreSQL schema before it begins
   listening for HTTP requests.
4. Open the service URL and check `/health`.

The first PostgreSQL startup creates the required tables and indexes. The
schema is idempotent and includes additive upgrades for the newer authentication,
refund, expiry, and check-in columns.

## 5. Important Free-plan limits

Render Free Web Services have an ephemeral filesystem. Render Free Postgres
currently provides 1 GB and expires 30 days after creation. It is suitable for
testing and demos, not durable production ticketing data. Export or migrate
important data before the database expires, or upgrade the database plan.

## 6. Security actions before deployment

The uploaded archive included a `.env` file and an `.env.example` with
credential-shaped values. Treat the database password and both application
secrets in that archive as exposed:

1. Rotate the PostgreSQL database password in Render.
2. Generate new `AUTH_SECRET` and `TICKET_SECRET` values.
3. Update the Render Web Service environment variables.
4. Ensure `.env` remains ignored by Git. Only commit `.env.example`.

Never paste the database URL or secret values into chat, issue trackers, or logs.
