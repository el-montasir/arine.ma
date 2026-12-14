import { Router } from 'express'
import { z } from 'zod'
import { requirePermission, requireSession } from '../../middleware/auth.middleware.js'
import { validate } from '../../middleware/validate.middleware.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { errorResponse } from '../../utils/api-response.js'
import { prisma } from '../../lib/prisma.js'
import { createApiKey, cleanScopes, GRANTABLE_SCOPES, GRANTABLE_GROUPS } from '../../lib/api-token.js'
import { logActivity } from '../../services/admin/activity-log.service.js'

// AI assistant keys (MCP). Managed from a normal login only: a key can never
// create, list or revoke keys. Each admin sees and manages their own keys.
const router = Router()
router.use(requireSession, requirePermission(PERMISSIONS.SECURITY_UPDATE))

const scopesField = z
  .array(z.enum(GRANTABLE_SCOPES))
  .min(1, 'اختر صلاحية واحدة على الأقل')
  .max(GRANTABLE_SCOPES.length)
const createKeySchema = z.object({ name: z.string().trim().min(1, 'الاسم مطلوب').max(60), scopes: scopesField })
const updateKeySchema = z.object({ scopes: scopesField })

// What this admin can hand to a key: grantable permissions they hold themselves.
const ownPermissions = (admin) =>
  admin.role === 'SUPER_ADMIN' ? GRANTABLE_SCOPES : GRANTABLE_SCOPES.filter((p) => admin.permissions?.includes(p))

const SELECT = { id: true, name: true, prefix: true, scopes: true, lastUsedAt: true, revokedAt: true, createdAt: true }

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const keys = await prisma.apiToken.findMany({
      where: { adminId: req.admin.id },
      orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      select: SELECT,
      take: 50,
    })
    const own = ownPermissions(req.admin)
    const groups = GRANTABLE_GROUPS.map((g) => ({ key: g.key, permissions: g.permissions.filter((p) => own.includes(p)) })).filter(
      (g) => g.permissions.length
    )
    res.json({ success: true, data: keys, groups })
  })
)

router.post(
  '/',
  validate(createKeySchema),
  asyncHandler(async (req, res) => {
    const scopes = cleanScopes(req.body.scopes).filter((p) => ownPermissions(req.admin).includes(p))
    if (!scopes.length) return errorResponse(res, 400, 'VALIDATION_ERROR', 'اختر صلاحية واحدة على الأقل')
    const created = await createApiKey(req.admin.id, req.body.name, scopes)
    if (!created) return errorResponse(res, 400, 'TOO_MANY_KEYS', 'وصلت إلى الحد الأقصى من المفاتيح (10). ألغِ مفتاحاً قديماً.')
    await logActivity({
      actor: req.admin,
      action: 'API_KEY_CREATED',
      resourceType: 'API_KEY',
      resourceId: created.id,
      details: { name: created.name, prefix: created.prefix, scopes: created.scopes },
      req,
    })
    // The full key is returned this one time only; the server keeps its hash.
    res.status(201).json({ success: true, data: created })
  })
)

router.put(
  '/:id',
  validate(updateKeySchema),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return errorResponse(res, 400, 'INVALID_ID', 'معرف غير صحيح')
    const key = await prisma.apiToken.findFirst({ where: { id, adminId: req.admin.id } })
    if (!key) return errorResponse(res, 404, 'NOT_FOUND', 'المفتاح غير موجود')
    if (key.revokedAt) return errorResponse(res, 400, 'KEY_REVOKED', 'هذا المفتاح ملغى')
    const scopes = cleanScopes(req.body.scopes).filter((p) => ownPermissions(req.admin).includes(p))
    if (!scopes.length) return errorResponse(res, 400, 'VALIDATION_ERROR', 'اختر صلاحية واحدة على الأقل')
    const updated = await prisma.apiToken.update({ where: { id }, data: { scopes }, select: SELECT })
    await logActivity({
      actor: req.admin,
      action: 'API_KEY_UPDATED',
      resourceType: 'API_KEY',
      resourceId: id,
      details: {
        name: key.name,
        added: scopes.filter((p) => !key.scopes.includes(p)),
        removed: key.scopes.filter((p) => !scopes.includes(p)),
      },
      req,
    })
    res.json({ success: true, data: updated })
  })
)

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) return errorResponse(res, 400, 'INVALID_ID', 'معرف غير صحيح')
    const key = await prisma.apiToken.findFirst({ where: { id, adminId: req.admin.id } })
    if (!key) return errorResponse(res, 404, 'NOT_FOUND', 'المفتاح غير موجود')
    if (!key.revokedAt) {
      await prisma.apiToken.update({ where: { id }, data: { revokedAt: new Date() } })
      await logActivity({
        actor: req.admin,
        action: 'API_KEY_REVOKED',
        resourceType: 'API_KEY',
        resourceId: id,
        details: { name: key.name, prefix: key.prefix },
        req,
      })
    }
    res.json({ success: true })
  })
)

export default router
