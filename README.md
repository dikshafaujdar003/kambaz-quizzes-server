# Kambaz Quizzes API

This is the separate backend for the Kambaz Quizzes client. It is intentionally
separate from the `webdev-server` assignment repository.

## Requirements

- Node.js 20 or newer
- npm

## Local development

```sh
npm install
cp .env.example .env
npm run dev
```

The API listens on `http://localhost:4000` by default. Check
`http://localhost:4000/api/health` for the health response. The client should
run at `http://localhost:3000`; set `NEXT_PUBLIC_API_URL` in the client only
when the API is hosted at a different origin.

`src/` contains the seed data. On startup, the server copies it into
`KAMBAZ_DATA_DIR/kambaz-quizzes.json` the first time, then reads and writes
that JSON file for persistence. The default directory is `./data` and is
gitignored.

## Environment

Copy `.env.example` to `.env` and configure:

| Variable | Purpose |
| --- | --- |
| `PORT` | Listening port; defaults to `4000`. |
| `CLIENT_URL` | Exact client origin allowed by CORS. |
| `SESSION_SECRET` | Secret used to sign login sessions; set a unique, long random value outside local development. |
| `KAMBAZ_DATA_DIR` | Writable directory for the persisted JSON database. |
| `SERVER_ENV` | Set to `production` behind HTTPS in deployment. |

For production, mount persistent storage at `KAMBAZ_DATA_DIR`, set
`SERVER_ENV=production`, `CLIENT_URL`, and a strong `SESSION_SECRET`, and
deploy the API over HTTPS. The default Express in-memory session store is
intended for a single-instance course project; use a shared session store if
running multiple API instances or requiring sessions to survive restarts.

The JSON database is suitable for the course demonstration, not concurrent
multi-instance production workloads. Back up the data file regularly.

## API capabilities

- Sign up, sign in/out, current session, and profile updates
- Course CRUD and student enrollments
- Quiz and question CRUD
- Server-side quiz attempt scoring, attempt limits, access-code checks, and
  correct-answer visibility rules

Passwords created by this API are stored as salted scrypt hashes. Quiz
answers are not included in student quiz responses until permitted by the
quiz's answer-visibility policy.

## Checks

```sh
npm run typecheck
```
