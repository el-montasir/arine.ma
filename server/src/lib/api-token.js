// API keys for AI assistants (MCP). A key acts as the admin who created it,
// limited to AI_KEY_SCOPES: reading the panel, editing books/packages and
// setting stock. Never deleting, never orders, never team or security.
import crypto from 'node:crypto'
import { prisma } from './prisma.js'
import { PERMISSIONS as P } from '../constants/permissions.js'

export const AI_KEY_SCOPES = [
  P.DASHBOARD_VIEW,
  P.PRODUCTS_VIEW,
  P.PRODUCTS_CREATE,
  P.PRODUCTS_UPDATE,
  P.PACKAGES_VIEW,
  P.PACKAGES_CREATE,
  P.PACKAGES_UPDATE,
  P.CATEGORIES_VIEW,
  P.ORDERS_VIEW,
  P.CUSTOMERS_VIEW,
  P.FINANCE_VIEW,
  P.STOCK_VIEW,
  P.STOCK_ADJUST,
  P.SUPPLIERS_VIEW,
  P.PURCHASES_VIEW,
]

// Deny by default: a key may only reach these admin routes (method + path,
// relative to /api/admin). Each route still runs its own permission check.
const KEY_ROUTES = [
  ['GET', /^\/(dashboard|products|packages|categories|orders|customers|profit|stock|suppliers|purchases|analytics)(\/[\w-]+)*$/],
  ['POST', /^\/(products|packages)$/],
  ['PUT', /^\/(products|packages)\/\d+$/],
  ['POST', /^\/stock\/products\/\d+\/adjust$/],
]

export function keyRouteAllowed(method, path) {
  return KEY_ROUTES.some(([m, re]) => m === method && re.test(path))
}

const KEY_PREFIX = 'arine_'
const MAX_ACTIVE_KEYS = 10

export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex')

export async function createApiKey(adminId, name) {
  const active = await prisma.apiToken.count({ where: { adminId, revokedAt: null } })
  if (active >= MAX_ACTIVE_KEYS) return null
  const key = KEY_PREFIX + crypto.randomBytes(32).toString('base64url')
  const row = await prisma.apiToken.create({
    data: { adminId, name, prefix: key.slice(0, 12), tokenHash: hashKey(key), scopes: AI_KEY_SCOPES },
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
  if (!token.scopes.includes(permission)) return false
  if (admin.role === 'SUPER_ADMIN') return true
  return Array.isArray(admin.permissions) && admin.permissions.includes(permission)
}
