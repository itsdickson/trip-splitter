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
| `NODE_ENV=production` | Makes the session cookie `secure` (needs HTTPS) and sends HSTS. The server refuses to start in production unless `TRUST_PROXY` is set. |
| `TRUST_PROXY` | Proxy hops to trust: `1` behind one reverse proxy (e.g. Render), `0`/`false` if directly exposed. Rate limits key on the client IP, so a wrong value either lumps all users into one IP (too low) or lets clients spoof their IP (too high). |
| `LOGIN_IP_MAX` | Failed logins allowed per IP per 15 min (default 100, 1000 in `DEMO_MODE`). Successful logins are not counted. Failures per IP+email are separately capped at 10. |
| `REGISTER_MAX_PER_HOUR` | Sign-up requests allowed per IP per hour (default 20, 200 in `DEMO_MODE`). Raise it if many people share one IP (office/NAT/classroom). |
| `CSP_CONNECT_SRC` | Extra `connect-src` origins, only `https://host[:port]`, space or comma separated. Needed only if this server serves the pages but the API is on another origin. |
| `HSTS_INCLUDE_SUBDOMAINS` | Set to `1` to add `includeSubDomains` to the HSTS header (sticky for months, so only if every subdomain is HTTPS). |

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
- Rate limits are in memory and per process (reset on restart, not shared across instances). Limited requests get `429`
  with a `Retry-After` header (seconds) and a JSON `{ "error": ... }` body.
- Known limitation: sign-up (`409 That email is already registered`) and invites (`404` for an unknown email vs `409`
  for already invited) reveal whether an email has an account. Sign-up probing is capped by `REGISTER_MAX_PER_HOUR`.
  Fully closing this needs email verification.
