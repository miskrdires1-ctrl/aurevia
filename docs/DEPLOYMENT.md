# Hosted deployment (Vercel + Neon)

The repository contains everything needed to host AUREVIA as two Vercel projects backed by one PostgreSQL database (Neon serverless Postgres works; any managed Postgres does):

| Vercel project | Root directory | What it serves |
| --- | --- | --- |
| `aurevia-api` | repository root | Serverless NestJS API (`vercel.json` + `api/index.js` → `apps/api/dist/serverless.js`) under `/api/v1` and `/api/docs` |
| `aurevia` | `apps/web` | Next.js 15 console + guest app; rewrites `/api/v1/*` and `/api/docs/*` to `API_PROXY_ORIGIN` so browser calls are same-origin |

## 1. Database

1. Create a PostgreSQL database (for example a Neon project) and keep the owner connection string for migrations. Prefer the direct host (`ep-xxx.<region>.aws.neon.tech`) for `prisma migrate deploy`.
2. Apply migrations and seed demo data as the owner:

   ```bash
   DATABASE_URL="postgresql://OWNER:...@DIRECT_HOST/aurevia?sslmode=require" \
   DIRECT_DATABASE_URL="postgresql://OWNER:...@DIRECT_HOST/aurevia?sslmode=require" \
   npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
   ```

   The migrations create the non-superuser `aurevia_app` role (NOLOGIN). Grant it login + a strong password and the RLS-safe DML grants:

   ```sql
   ALTER ROLE aurevia_app WITH LOGIN PASSWORD '<strong-password>';
   GRANT CONNECT ON DATABASE aurevia TO aurevia_app;
   GRANT USAGE ON SCHEMA public TO aurevia_app;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aurevia_app;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aurevia_app;
   ```

3. Seed the demo tenant (owner connection, because RLS is bypassed only by the owner):

   ```bash
   cd apps/api && DATABASE_URL="postgresql://OWNER:..." DIRECT_DATABASE_URL="postgresql://OWNER:..." \
     ../../node_modules/.bin/ts-node --transpile-only prisma/seed.ts
   ```

   Rotate the platform-admin password after seeding before exposing the site.

Runtime connections must use the pooled host (`ep-xxx-pooler.<region>.aws.neon.tech`) with the **`aurevia_app`** role so Row-Level Security applies: `postgresql://aurevia_app:<pw>@POOLER_HOST/aurevia?sslmode=require&pgbouncer=true`.

## 2. Environment variables

**`aurevia-api`** (Production):

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | pooled Neon URL for `aurevia_app` (RLS enforced) |
| `DIRECT_DATABASE_URL` | direct owner URL (required by the Prisma schema; not used per request) |
| `JWT_ACCESS_SECRET` | random 48-byte secret (`crypto.randomBytes(48).toString('base64url')`) |
| `APP_ENCRYPTION_KEY` | 32-byte base64 key (`crypto.randomBytes(32).toString('base64')`) |
| `WEB_ORIGINS` | comma-separated console origins, e.g. `https://aurevia.vercel.app` |
| `GUEST_APP_URL` | `https://aurevia.vercel.app/guest` (QR codes point to `${GUEST_APP_URL}/${token}`) |
| `COOKIE_SECURE` | `true` |

**`aurevia`** (Production, build-time):

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | `/api/v1` (relative: same-origin calls through the rewrite) |
| `API_PROXY_ORIGIN` | `https://aurevia-api.vercel.app` (the API project's production URL) |

Optional: set both projects' serverless function region to the region closest to the database (for Neon `us-east-2`, use `cle1`).

## 3. Deploy

```bash
# API project (root directory = repository root)
vercel link --project aurevia-api
vercel deploy --prod

# Web project (root directory = apps/web)
cd apps/web
vercel link --project aurevia
vercel deploy --prod
```

The API project's `vercel.json` runs `prisma generate && nest build`, bundles `apps/api/dist` plus the Prisma query engine (`rhel-openssl-3.0.x`) and rewrites every path to `api/index.js`. `apps/api/src/serverless.ts` boots the Nest application once per warm instance without binding a port.

## Notes and limitations

- **Realtime**: the Socket.IO gateway needs a long-lived server and is not available on Vercel serverless functions. Realtime is a delivery hint only — every page refetches from the API, dashboard actions refresh their data, and the guest tracking page polls every 4 seconds, so the hosted demo stays functional; staff screens just do not push live updates between clients.
- **Cold starts**: Neon suspends idle compute; the first request after a pause may take about a second.
- **Serverless limits**: request bodies are capped by the function platform (fine for the JSON API; receipts are fetched, not streamed). Prisma transactions use the default 5 s timeout, sufficient with the function running in the database's region.
- **Quick Tunnel preview**: the public preview in the README is `cloudflared tunnel --url http://127.0.0.1:3000` in front of a local API + web pair. It needs no account but the URL lives only while the local processes run; use the Vercel deployment above for a permanent address.
