// API keys for AI assistants (MCP). A key acts as the admin who created it,
// limited to the permissions chosen for that key (its scopes). Team and
// security permissions can never be given to a key: with them an assistant
// could create itself an account or new keys.
import crypto from 'node:crypto'
import { prisma } from './prisma.js'
import { PERMISSIONS as P, ALL_PERMISSIONS, PERMISSION_GROUPS } from '../constants/permissions.js'

const NEVER_GRANTED = new Set([
  P.ADMIN_USERS_VIEW,
  P.ADMIN_USERS_CREATE,
  P.ADMIN_USERS_UPDATE,
  P.ADMIN_USERS_DISABLE,
  P.ADMIN_USERS_DELETE,
  P.SECURITY_VIEW,
  P.SECURITY_UPDATE,
])

export const GRANTABLE_SCOPES = ALL_PERMISSIONS.filter((p) => !NEVER_GRANTED.has(p))

export const GRANTABLE_GROUPS = PERMISSION_GROUPS.map((g) => ({
  key: g.key,
  permissions: g.permissions.filter((p) => !NEVER_GRANTED.has(p)),
})).filter((g) => g.permissions.length)

// Keeps only known, grantable permissions (order and duplicates normalised).
export const cleanScopes = (scopes) => GRANTABLE_SCOPES.filter((p) => scopes.includes(p))

const KEY_PREFIX = 'arine_'
const MAX_ACTIVE_KEYS = 10

export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex')

export async function createApiKey(adminId, name, scopes) {
  const active = await prisma.apiToken.count({ where: { adminId, revokedAt: null } })
  if (active >= MAX_ACTIVE_KEYS) return null
  const key = KEY_PREFIX + crypto.randomBytes(32).toString('base64url')
  const row = await prisma.apiToken.create({
    data: { adminId, name, prefix: key.slice(0, 12), tokenHash: hashKey(key), scopes: cleanScopes(scopes) },
    select: { id: true, name: true, prefix: true, scopes: true, createdAt: true },
  })
  return { ...row, key }
}

export function bearerKey(req) {
  const h = req.headers?.authorization
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null
  const key = h.slice(7).trim()
  return key.startsWith(KEY_PREFIX) && key.length < 200 ? key : null
}

const ADMIN_SELECT = {
  id: true,
  username: true,
  email: true,
  name: true,
  role: true,
  status: true,
  permissions: true,
  isActive: true,
}
const TOUCH_EVERY_MS = 5 * 60 * 1000

// Returns { admin, token } for a valid, unrevoked key of an active admin.
export async function verifyApiKey(key) {
  const token = await prisma.apiToken.findUnique({
    where: { tokenHash: hashKey(key) },
    include: { admin: { select: ADMIN_SELECT } },
  })
  if (!token || token.revokedAt) return null
  const { admin } = token
  if (!admin || !admin.isActive || (admin.status && admin.status !== 'ACTIVE')) return null
  if (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
    prisma.apiToken.update({ where: { id: token.id }, data: { lastUsedAt: new Date() } }).catch(() => {})
  }
  return { admin, token: { id: token.id, name: token.name, scopes: token.scopes } }
}

// A key may use a permission only if it is in the key's scopes AND the admin has it.
export function keyAllows(admin, token, permission) {
  if (NEVER_GRANTED.has(permission) || !token.scopes.includes(permission)) return false
  if (admin.role === 'SUPER_ADMIN') return true
  return Array.isArray(admin.permissions) && admin.permissions.includes(permission)
}
