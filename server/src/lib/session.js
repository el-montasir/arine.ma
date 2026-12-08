import 'dotenv/config'
import session from 'express-session'
import connectPgSimple from 'connect-pg-simple'
import pg from 'pg'

// Server-side admin sessions stored in the existing PostgreSQL database
// (survives restarts, works across one instance, no extra infra).
// The session secret is loaded from server/.env — never hardcoded.
const SESSION_SECRET = process.env.SESSION_SECRET
if (!SESSION_SECRET) {
  throw new Error('SESSION_SECRET missing from server/.env — refusing to boot without it.')
}

const PGStore = connectPgSimple(session)
const { Pool } = pg

// Keep connections warm: the admin polls every few seconds, and a fresh TLS
// connection to the database costs far more than the query itself.
export const sessionPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 5 * 60 * 1000,
  keepAlive: true,
})
sessionPool.on('error', (err) => {
  console.error('[SESSION_POOL_ERROR] Unexpected error on idle client:', err.message)
})

export const sessionMiddleware = session({
  store: new PGStore({
    pool: sessionPool,
    createTableIfMissing: true, // creates the "session" table on first use
    // Sessions have a fixed 12 h lifetime (no rolling), so refreshing the
    // expiry on every request would only cost an UPDATE per admin call.
    disableTouch: true,
  }),
  name: 'arine.admin.sid', // distinct from any future user-facing cookie
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false, // no cookie for anonymous requests
  cookie: {
    httpOnly: true, // JS never sees the token
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 12, // 12 hours
  },
})