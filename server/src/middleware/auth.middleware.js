import { prisma } from '../lib/prisma.js'
import { errorResponse } from '../utils/api-response.js'
import { hasPermission } from '../constants/permissions.js'
import { bearerKey, verifyApiKey, keyAllows } from '../lib/api-token.js'
import { keyRouteAllowed } from '../lib/admin-catalog.js'

// Server-side authorization gate for every /api/admin route.
// The browser can never mark itself authenticated — the session id is a random
// server-generated token (httpOnly cookie), and the admin row is re-read from
// the database on every request so role/deactivation changes apply immediately.
export async function requireAuth(req, res, next) {
  try {
    // AI assistant key (MCP): acts as its admin, limited to the key's scopes.
    const key = bearerKey(req)
    if (key) {
      const path = req.originalUrl.split('?')[0].replace(/^\/api\/admin/, '')
      if (!keyRouteAllowed(req.method, path)) {
        return errorResponse(res, 403, 'PERMISSION_DENIED', 'هذا المفتاح لا يسمح بهذا الإجراء')
      }
      const found = await verifyApiKey(key)
      if (!found) return errorResponse(res, 401, 'UNAUTHORIZED', 'مفتاح غير صالح أو ملغى')
      const label = found.admin.name || found.admin.username
      // The name shows up in the activity log, so AI actions are recognisable.
      req.admin = { ...found.admin, name: `${label} (AI: ${found.token.name})` }
      req.apiToken = found.token
      return next()
    }

    const adminId = req.session?.adminId
    if (!adminId) {
      return errorResponse(res, 401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول')
    }

    const admin = await prisma.admin.findUnique({
      where: { id: adminId },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        phone: true,
        role: true,
        status: true,
        permissions: true,
        isActive: true,
        lastLoginAt: true,
        notes: true,
        createdBy: true,
        createdAt: true,
        updatedAt: true,
      },
    })

    if (!admin || !admin.isActive || (admin.status && admin.status !== 'ACTIVE')) {
      // Session still points at a removed/disabled/suspended account — destroy it.
      req.session.destroy(() => {})
      return errorResponse(res, 401, 'UNAUTHORIZED', 'الحساب معطل أو الجلسة غير صالحة')
    }

    req.admin = admin // role & permissions come from the DB, never from the client request
    next()
  } catch (err) {
    next(err)
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.admin || req.apiToken || !roles.includes(req.admin.role)) {
      return errorResponse(res, 403, 'FORBIDDEN', 'لا تملك صلاحية هذه العملية')
    }
    next()
  }
}

// Session-only routes (account, security, API keys): an AI key is refused.
export function requireSession(req, res, next) {
  if (req.apiToken) return errorResponse(res, 403, 'PERMISSION_DENIED', 'هذا المفتاح لا يسمح بهذا الإجراء')
  next()
}
requireSession.sessionOnly = true

/**
 * Middleware that checks if logged-in admin has at least one of the required permissions.
 * SUPER_ADMIN role automatically bypasses and has full access.
 */
export function requirePermission(...permissions) {
  const check = (req, res, next) => {
    if (!req.admin) {
      return errorResponse(res, 401, 'UNAUTHORIZED', 'يرجى تسجيل الدخول')
    }

    if (req.apiToken) {
      if (permissions.some((p) => keyAllows(req.admin, req.apiToken, p))) return next()
      return errorResponse(res, 403, 'PERMISSION_DENIED', 'هذا المفتاح لا يسمح بهذا الإجراء')
    }

    if (req.admin.role === 'SUPER_ADMIN') {
      return next()
    }

    const adminPerms = Array.isArray(req.admin.permissions) ? req.admin.permissions : []
    const hasAny = permissions.some((p) => adminPerms.includes(p))

    if (!hasAny) {
      return errorResponse(
        res,
        403,
        'PERMISSION_DENIED',
        'ليس لديك الصلاحيات الكافية للوصول إلى هذا القسم أو تنفيذ هذا الإجراء'
      )
    }

    next()
  }
  // Read by the route catalog (src/lib/admin-catalog.js) to know what each route needs.
  check.permissions = permissions
  return check
}
