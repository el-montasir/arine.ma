import express, { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { recordPing } from '../services/analytics/visitors.service.js'

const router = Router()

// Storefront heartbeat: a page view or a ping every 30 s while the tab is open.
const pingLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false })

const ownHost = (() => {
  try {
    return new URL((process.env.FRONTEND_URL || 'https://arine.ma').split(',')[0].trim()).hostname.replace(/^www\./, '')
  } catch {
    return 'arine.ma'
  }
})()

// Sent as text/plain (navigator.sendBeacon / simple fetch) so the browser
// needs no CORS preflight; parsed here.
router.post('/ping', pingLimiter, express.text({ type: '*/*', limit: '4kb' }), async (req, res) => {
  let body = null
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
  } catch {
    return res.status(204).end()
  }
  try {
    await recordPing(body, { ip: req.ip, userAgent: req.get('user-agent') || '', ownHost })
  } catch (err) {
    console.error('[live] ping failed:', err.message)
  }
  res.status(204).end()
})

export default router
