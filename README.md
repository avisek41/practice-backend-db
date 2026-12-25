# Markdown Blog & Publishing API

NestJS + Prisma + PostgreSQL (Supabase) API for a Markdown blog: authentication, posts with slugs and cover images, tags, search, comments, likes, and bookmarks.

## Prerequisites

- Node.js 20+
- pnpm
- A PostgreSQL database (this project uses Supabase)
- A Supabase Storage bucket for post cover images

## Local setup

```bash
pnpm install
npx prisma generate
```

Create a `.env` file with these variable **names** (do not commit real values):

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string used by the NestJS Prisma client |
| `DIRECT_URL` | Direct/session Postgres URL used by Prisma schema commands |
| `JWT_ACCESS_SECRET` | Secret for signing access tokens |
| `JWT_REFRESH_SECRET` | Secret for signing refresh tokens |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key for storage uploads |
| `SUPABASE_STORAGE_BUCKET` | Storage bucket name for post cover images |
| `CORS_ORIGINS` | Comma-separated browser origins allowed to call the API with credentials |
| `PORT` | HTTP port (defaults to `3000`) |

Then sync the schema if needed:

```bash
npx prisma db push
```

If the live `Post` table already has rows and `slug` is missing, run `prisma/backfill-post-slugs.sql` before `npx prisma db push`.

### CORS

`CORS_ORIGINS` is parsed as a comma-separated list. Whitespace is trimmed and empty entries are ignored.

- If `CORS_ORIGINS` is set, only those origins are allowed, with `credentials: true`.
- If `CORS_ORIGINS` is unset outside production, the API allows local development origins: `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173`, and `http://127.0.0.1:5173`.
- If `CORS_ORIGINS` is unset in production, cross-origin browser access is denied (`origin: false`).

The API never pairs `origin: '*'` with `credentials: true`.

## Common commands

```bash
pnpm start:dev          # watch mode
pnpm build              # compile
pnpm test               # unit tests
pnpm test:e2e           # e2e tests
pnpm lint               # oxlint
npx prisma generate     # generate Prisma Client
npx prisma db push      # sync Prisma schema to the database
```

Swagger UI: [http://localhost:3000/api](http://localhost:3000/api)

`GET /health` checks Postgres and returns `{ "status": "ok", "database": "up" }` when healthy.

## Endpoints

| Area | Method | Path | Auth |
| --- | --- | --- | --- |
| Health | `GET` | `/health` | Public |
| Auth | `POST` | `/auth/login` | Public |
| Auth | `POST` | `/auth/refresh` | Public |
| Auth | `POST` | `/auth/logout` | Bearer |
| Auth | `GET` | `/auth/sessions` | Bearer |
| Auth | `DELETE` | `/auth/sessions/:familyId` | Bearer |
| Auth | `POST` | `/auth/logout-all` | Bearer |
| Auth | `POST` | `/auth/change-password` | Bearer |
| Users | `POST` | `/users` | Public |
| Users | `GET` | `/users` | Public |
| Users | `GET` | `/users/me` | Bearer |
| Posts | `GET` | `/posts` | Optional |
| Posts | `GET` | `/posts/:id` | Optional |
| Posts | `GET` | `/posts/slug/:slug` | Optional |
| Posts | `POST` | `/posts` | Bearer |
| Posts | `PATCH` | `/posts/:id` | Bearer |
| Posts | `DELETE` | `/posts/:id` | Bearer |
| Cover images | `POST` | `/posts/:id/cover` | Bearer |
| Cover images | `DELETE` | `/posts/:id/cover` | Bearer |
| Tags | `GET` | `/tags` | Public |
| Comments | `GET` | `/posts/:postId/comments` | Optional |
| Comments | `POST` | `/posts/:postId/comments` | Bearer |
| Comments | `PATCH` | `/comments/:id` | Bearer |
| Comments | `DELETE` | `/comments/:id` | Bearer |
| Likes & bookmarks | `POST` | `/posts/:id/like` | Bearer |
| Likes & bookmarks | `POST` | `/posts/:id/bookmark` | Bearer |
| Likes & bookmarks | `GET` | `/posts/bookmarks` | Bearer |

`GET /users` and other list endpoints accept `page` and `limit` query parameters.
