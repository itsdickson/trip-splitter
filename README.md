# Trip Splitter

Sign up, create trips, invite other registered users by email, and log group expenses
(paid by one person, owed by others). The trip page shows each person's balance and a
simple "who pays whom" list.

Stack: Node 22.5+ (uses built-in `node:sqlite`), Express, express-session, bcryptjs.
Plain HTML/CSS/JS frontend, no build step.

## Run

```powershell
cd trip-splitter
npm install
npm start          # http://localhost:3000
```

The SQLite database is created at `data/app.db` on first start (gitignored).

## Config (env vars)

| Var | Purpose |
|---|---|
| `PORT` | Port (default 3000) |
| `SESSION_SECRET` | Cookie signing secret. If unset a random one is used, so restarts log everyone out. |
| `DB_PATH` | SQLite file path (default `data/app.db`) |
| `NODE_ENV=production` | Makes the session cookie `secure` (needs HTTPS) |
| `TRUST_PROXY` | Set when behind a reverse proxy |

Sessions are held in memory (fine for dev / single process). Use a persistent session
store before deploying for real.

## Notes

- Money is stored as integer cents. Equal splits give leftover cents to the first people (by id).
- Only registered users can be invited; they accept or decline from their trips page.
- A member who is part of an expense can't be removed until those expenses are edited or deleted.
- `npm run smoke` runs an end-to-end API check against a temporary in-memory database.
