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

## Demo mode (fake accounts, no real DB)

```powershell
$env:DEMO_MODE='1'; npm start
```

Uses an in-memory database seeded on startup with five fake users
(`ann|ben|cat|dev|eli@demo.test`, password `demo1234`), two trips with expenses, and a pending
invite for Eli. The login page shows one-click buttons. Everything resets on restart.
Never enable `DEMO_MODE` with real data: it publishes the demo credentials.

## Config (env vars)

| Var | Purpose |
|---|---|
| `PORT` | Port (default 3000) |
| `SESSION_SECRET` | Cookie signing secret. Required when `NODE_ENV=production` (startup fails without it). If unset elsewhere a random one is used, so cookies are invalidated on restart; with a file DB a loud warning is logged, because every restart then orphans stored sessions. |
| `DB_PATH` | SQLite file path (default `data/app.db`) |
| `DEMO_MODE` | In-memory DB seeded with fake accounts (see above) |
| `NODE_ENV=production` | Makes the session cookie `secure` (needs HTTPS) |
| `TRUST_PROXY` | Set when behind a reverse proxy |

Sessions are stored in the same SQLite database as the app data (table `sessions`, keyed by a
SHA-256 of the session id, expired rows purged every 15 minutes), so they survive restarts
whenever the database does and `SESSION_SECRET` stays the same. In `DEMO_MODE` the database is in
memory, so sessions reset with the data.

**Single instance only.** Both the data and the sessions live in one SQLite file. Do not run
several app instances against the same file (for example on a shared disk): concurrent SQLite
writes across hosts are unsafe. To scale out, move to a networked database and a shared session
store such as Redis.

## Notes

- Money is stored as integer cents. Equal splits give leftover cents to the first people (by id).
- Only registered users can be invited; they accept or decline from their trips page.
- A member who is part of an expense can't be removed until those expenses are edited or deleted.
- `npm run smoke` runs an end-to-end API check against a temporary in-memory database.
