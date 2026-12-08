import geoip from 'fast-geoip'
import { prisma } from '../../lib/prisma.js'

// Live visitors are kept in memory (one API instance); history goes to
// site_sessions / site_item_views. No IP address is ever stored: it is only
// turned into a city here.

const LIVE_TTL_MS = 70_000 // two missed 30 s heartbeats = gone
const DB_TOUCH_MS = 120_000 // lastSeenAt is refreshed at most every 2 min
const TZ = 'Africa/Casablanca'

const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|uptime|monitor/i
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const KINDS = new Set(['home', 'shop', 'book', 'package', 'packages', 'cart', 'checkout', 'success', 'track', 'other'])
const EVENTS = new Set(['view', 'beat', 'cart', 'checkout', 'order'])

const live = new Map() // sessionId -> live entry
const titleCache = new Map() // 'BOOK:7' -> title (bounded)

async function itemTitle(kind, id) {
  const key = `${kind}:${id}`
  if (titleCache.has(key)) return titleCache.get(key)
  const row =
    kind === 'book'
      ? await prisma.product.findUnique({ where: { id }, select: { title: true } })
      : await prisma.package.findUnique({ where: { id }, select: { title: true } })
  if (titleCache.size > 2000) titleCache.delete(titleCache.keys().next().value)
  titleCache.set(key, row?.title || null)
  return row?.title || null
}
const geoCache = new Map() // ip -> { city, country, lat, lon } (bounded)

// Loopback / private networks have no meaningful location.
const PRIVATE_IP = /^(::1$|::ffff:(127|10|192\.168)\.|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|fc|fd|fe80)/i

async function locate(ip) {
  if (!ip || PRIVATE_IP.test(ip)) return null
  if (geoCache.has(ip)) return geoCache.get(ip)
  let geo = null
  try {
    const hit = await geoip.lookup(ip)
    if (hit) geo = { city: hit.city || null, country: hit.country || null, lat: hit.ll?.[0] ?? null, lon: hit.ll?.[1] ?? null }
  } catch {
    geo = null
  }
  if (geoCache.size > 5000) geoCache.delete(geoCache.keys().next().value)
  geoCache.set(ip, geo)
  return geo
}

export function deviceOf(ua = '') {
  if (/(tablet|ipad|playbook|silk)|(android(?!.*mobi))/i.test(ua)) return 'tablet'
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'mobile'
  return 'desktop'
}

// utm_source wins; otherwise the referring site; otherwise direct.
export function sourceOf(utmSource, referrer, ownHost) {
  const text = `${utmSource || ''} ${(() => {
    try {
      const host = new URL(referrer).hostname
      return host === ownHost || host.endsWith(`.${ownHost}`) ? '' : host
    } catch {
      return ''
    }
  })()}`.toLowerCase()
  if (!text.trim()) return 'direct'
  if (/instagram|\big\b/.test(text)) return 'instagram'
  if (/facebook|fb\.|\bfb\b|messenger/.test(text)) return 'facebook'
  if (/whatsapp|wa\.me/.test(text)) return 'whatsapp'
  if (/tiktok/.test(text)) return 'tiktok'
  if (/google/.test(text)) return 'google'
  if (/youtube|youtu\.be/.test(text)) return 'youtube'
  return 'other'
}

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null)

/**
 * One ping from the storefront. Returns false when ignored (bot / bad input).
 * body: { v: visitorId, s: sessionId, e: event, p: path, k: pageKind,
 *         id: itemId, ref: referrer, src: utm_source, o: orderNumber }
 */
export async function recordPing(body, { ip, userAgent, ownHost }) {
  if (!body || BOT_UA.test(userAgent || '')) return false
  const sessionId = body.s
  const visitorId = body.v
  const event = EVENTS.has(body.e) ? body.e : 'beat'
  if (!ID_RE.test(sessionId || '') || !ID_RE.test(visitorId || '')) return false

  const now = Date.now()
  let entry = live.get(sessionId)
  const kind = KINDS.has(body.k) ? body.k : 'other'
  const itemId = Number.isInteger(body.id) && body.id > 0 ? body.id : null

  if (!entry) {
    const geo = await locate(ip)
    entry = {
      sessionId,
      visitorId,
      city: geo?.city || null,
      country: geo?.country || null,
      lat: geo?.lat ?? null,
      lon: geo?.lon ?? null,
      device: deviceOf(userAgent),
      source: sourceOf(clip(body.src, 60), clip(body.ref, 300), ownHost),
      startedAt: now,
      dbTouchedAt: 0,
      cart: false,
      checkout: false,
    }
    live.set(sessionId, entry)
  }
  entry.lastSeen = now
  if (body.p) entry.path = clip(body.p, 200)
  entry.kind = kind
  // Title of the book/package being viewed, looked up here (never trusted from the page).
  if (event === 'view') entry.title = itemId && (kind === 'book' || kind === 'package') ? await itemTitle(kind, itemId) : null

  // Persist: create the session row once, then only meaningful changes.
  const data = {}
  if (event === 'view') data.pageviews = { increment: 1 }
  if (event === 'cart' && !entry.cart) data.addedToCart = entry.cart = true
  if ((event === 'checkout' || kind === 'checkout') && !entry.checkout) data.reachedCheckout = entry.checkout = true
  if (event === 'order' && body.o) data.orderNumber = clip(body.o, 40)
  if (Object.keys(data).length || now - entry.dbTouchedAt > DB_TOUCH_MS) {
    entry.dbTouchedAt = now
    data.lastSeenAt = new Date(now)
    await prisma.siteSession.upsert({
      where: { id: sessionId },
      update: data,
      create: {
        id: sessionId,
        visitorId,
        city: entry.city,
        country: entry.country,
        device: entry.device,
        source: entry.source,
        landingPath: entry.path || null,
        pageviews: event === 'view' ? 1 : 0,
        addedToCart: entry.cart,
        reachedCheckout: entry.checkout,
        orderNumber: event === 'order' ? clip(body.o, 40) : null,
      },
    })
  }

  // Daily view counter for book / package pages.
  if (event === 'view' && itemId && (kind === 'book' || kind === 'package')) {
    const itemType = kind === 'book' ? 'BOOK' : 'PACKAGE'
    await prisma.$executeRaw`
      INSERT INTO site_item_views (day, "itemType", "itemId", views)
      VALUES ((now() AT TIME ZONE ${TZ})::date, ${itemType}, ${itemId}, 1)
      ON CONFLICT (day, "itemType", "itemId") DO UPDATE SET views = site_item_views.views + 1`
  }
  return true
}

function prune(now = Date.now()) {
  for (const [id, e] of live) if (now - e.lastSeen > LIVE_TTL_MS) live.delete(id)
}

// Who is on the store right now (for the admin live map).
export function getLiveVisitors() {
  prune()
  const visitors = [...live.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map((e) => ({
      id: e.sessionId.slice(0, 8),
      city: e.city,
      country: e.country,
      lat: e.lat,
      lon: e.lon,
      device: e.device,
      source: e.source,
      path: e.path,
      kind: e.kind,
      title: e.title,
      cart: e.cart,
      checkout: e.checkout,
      since: new Date(e.startedAt).toISOString(),
    }))
  const byKind = (k) => visitors.filter((v) => v.kind === k).length
  return {
    online: visitors.length,
    inCheckout: byKind('checkout'),
    inCart: byKind('cart'),
    visitors,
  }
}

// ── Reports ──────────────────────────────────────────────────────────────────

// Range boundaries in Moroccan time. Custom dates are 'YYYY-MM-DD' (inclusive).
export async function resolveRange(range, from, to) {
  const rows = await prisma.$queryRaw`
    SELECT
      (date_trunc('day', now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ}) AS today,
      (date_trunc('month', now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ}) AS month`
  const today = rows[0].today
  const month = rows[0].month
  const day = 86_400_000
  switch (range) {
    case 'yesterday':
      return { start: new Date(today.getTime() - day), end: today, hourly: true }
    case '7d':
      return { start: new Date(today.getTime() - 6 * day), end: new Date(today.getTime() + day), hourly: false }
    case '30d':
      return { start: new Date(today.getTime() - 29 * day), end: new Date(today.getTime() + day), hourly: false }
    case 'month':
      return { start: month, end: new Date(today.getTime() + day), hourly: false }
    case 'lastmonth': {
      const r = await prisma.$queryRaw`
        SELECT (date_trunc('month', (now() AT TIME ZONE ${TZ}) - interval '1 month') AT TIME ZONE ${TZ}) AS start`
      return { start: r[0].start, end: month, hourly: false }
    }
    case 'custom': {
      const ok = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
      if (!ok(from) || !ok(to) || from > to) return null
      const r = await prisma.$queryRaw`
        SELECT (${from}::date::timestamp AT TIME ZONE ${TZ}) AS start,
               ((${to}::date + 1)::timestamp AT TIME ZONE ${TZ}) AS "end"`
      const span = r[0].end - r[0].start
      return { start: r[0].start, end: r[0].end, hourly: span <= day }
    }
    default: // today
      return { start: today, end: new Date(today.getTime() + day), hourly: true }
  }
}

const num = (v) => Number(v || 0)

export async function getVisitorReport({ start, end, hourly }) {
  const bucket = hourly ? 'hour' : 'day'
  const [totals, series, cities, devices, sources, items, orders] = await Promise.all([
    prisma.$queryRaw`
      SELECT count(DISTINCT "visitorId") AS visitors, count(*) AS sessions,
             coalesce(sum(pageviews), 0) AS pageviews,
             count(*) FILTER (WHERE "addedToCart") AS carts,
             count(*) FILTER (WHERE "reachedCheckout") AS checkouts
      FROM site_sessions WHERE "startedAt" >= ${start} AND "startedAt" < ${end}`,
    // Every hour/day of the range up to now, empty ones included, so the
    // chart keeps a real time axis.
    prisma.$queryRaw`
      WITH buckets AS (
        SELECT generate_series(
          date_trunc(${bucket}, ${start}::timestamptz AT TIME ZONE ${TZ}),
          date_trunc(${bucket}, (least(${end}::timestamptz, now()) - interval '1 second') AT TIME ZONE ${TZ}),
          ('1 ' || ${bucket})::interval) AS b
      ), counts AS (
        SELECT date_trunc(${bucket}, "startedAt" AT TIME ZONE ${TZ}) AS b,
               count(DISTINCT "visitorId") AS visitors, count(*) AS sessions
        FROM site_sessions WHERE "startedAt" >= ${start} AND "startedAt" < ${end}
        GROUP BY 1
      )
      SELECT to_char(buckets.b, 'YYYY-MM-DD"T"HH24') AS t,
             coalesce(counts.visitors, 0) AS visitors, coalesce(counts.sessions, 0) AS sessions
      FROM buckets LEFT JOIN counts ON counts.b = buckets.b
      ORDER BY buckets.b`,
    prisma.$queryRaw`
      SELECT coalesce(city, '') AS city, coalesce(country, '') AS country, count(DISTINCT "visitorId") AS visitors
      FROM site_sessions WHERE "startedAt" >= ${start} AND "startedAt" < ${end}
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`,
    prisma.$queryRaw`
      SELECT device AS key, count(*) AS sessions FROM site_sessions
      WHERE "startedAt" >= ${start} AND "startedAt" < ${end} GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw`
      SELECT source AS key, count(*) AS sessions FROM site_sessions
      WHERE "startedAt" >= ${start} AND "startedAt" < ${end} GROUP BY 1 ORDER BY 2 DESC`,
    prisma.$queryRaw`
      SELECT "itemType", "itemId", sum(views) AS views FROM site_item_views
      WHERE day >= (${start} AT TIME ZONE ${TZ})::date AND day < (${end} AT TIME ZONE ${TZ})::date
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`,
    // Storefront orders in the range (typed admin orders are not visits).
    prisma.order.count({ where: { source: 'WEBSITE', createdAt: { gte: start, lt: end } } }),
  ])

  const bookIds = items.filter((i) => i.itemType === 'BOOK').map((i) => i.itemId)
  const pkgIds = items.filter((i) => i.itemType === 'PACKAGE').map((i) => i.itemId)
  const [books, pkgs] = await Promise.all([
    bookIds.length ? prisma.product.findMany({ where: { id: { in: bookIds } }, select: { id: true, title: true } }) : [],
    pkgIds.length ? prisma.package.findMany({ where: { id: { in: pkgIds } }, select: { id: true, title: true } }) : [],
  ])
  const titleOf = (type, id) => (type === 'BOOK' ? books : pkgs).find((x) => x.id === id)?.title || `#${id}`

  const t = totals[0]
  const sessions = num(t.sessions)
  return {
    range: { start, end, hourly },
    totals: {
      visitors: num(t.visitors),
      sessions,
      pageviews: num(t.pageviews),
      carts: num(t.carts),
      checkouts: num(t.checkouts),
      orders,
      conversion: sessions ? Math.round((orders / sessions) * 1000) / 10 : 0,
    },
    series: series.map((r) => ({ t: r.t, visitors: num(r.visitors), sessions: num(r.sessions) })),
    cities: cities.map((r) => ({ city: r.city || null, country: r.country || null, visitors: num(r.visitors) })),
    devices: devices.map((r) => ({ key: r.key, sessions: num(r.sessions) })),
    sources: sources.map((r) => ({ key: r.key, sessions: num(r.sessions) })),
    topItems: items.map((r) => ({ type: r.itemType, id: r.itemId, title: titleOf(r.itemType, r.itemId), views: num(r.views) })),
  }
}
