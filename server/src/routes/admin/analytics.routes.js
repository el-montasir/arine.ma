import { Router } from 'express'
import { requirePermission } from '../../middleware/auth.middleware.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { asyncHandler } from '../../utils/async-handler.js'
import { errorResponse } from '../../utils/api-response.js'
import { getLiveVisitors, resolveRange, getVisitorReport } from '../../services/analytics/visitors.service.js'

const router = Router()

router.get('/live', requirePermission(PERMISSIONS.DASHBOARD_VIEW), (req, res) => {
  res.json({ success: true, data: getLiveVisitors() })
})

router.get(
  '/summary',
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  asyncHandler(async (req, res) => {
    const range = await resolveRange(String(req.query.range || 'today'), req.query.from, req.query.to)
    if (!range) return errorResponse(res, 400, 'INVALID_RANGE', 'الفترة غير صحيحة')
    res.json({ success: true, data: await getVisitorReport(range) })
  })
)

export default router
