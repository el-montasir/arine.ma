// Integration test for the owner's push notifications on order status changes
// (courier, admin panel, AI key). Real PostgreSQL, a local mock of DIGYLOG, and
// web-push intercepted, so nothing reaches the real courier or a real phone.
// Refuses to run unless DATABASE_URL names a test database.
//
//   DATABASE_URL=postgresql://…/arine_sadaqa_test node scripts/test-status-push-postgres.mjs

import http from 'node:http'

if (!/test/i.test(process.env.DATABASE_URL || '')) {
  console.error('Refusing to run: DATABASE_URL must point to a database whose name contains "test".')
  process.exit(1)
}

// ── Mock DIGYLOG ─────────────────────────────────────────────────────────────
const parcels = new Map()
let created = 0
const courier = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const send = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const path = req.url.replace(/^\/api\/v2\/seller/, '')
    if (req.method === 'GET' && path === '/cities') return send(200, [{ id: 32, name: 'FES', nameAr: 'فاس' }])
    if (req.method === 'POST' && path === '/orders/standard') {
      const o = JSON.parse(raw).orders[0]
      const tracking = `PUSH${++created}`
      parcels.set(tracking, { statusId: 0, status: 'Non envoyée', num: o.num })
      return send(200, [{ isSuccess: true, errors: [], num: o.num, cost: '20.00', traking: tracking }])
    }
    const m = path.match(/^\/order\/([^/]+)\/infos$/)
    if (req.method === 'GET' && m) {
      const p = parcels.get(m[1])
      if (!p) return send(404, { message: 'not found' })
      return send(200, { traking: m[1], num: p.num, idStatus: p.statusId, status: p.status, deliveryCost: '20.00', fees: { deliveryCost: 20 } })
    }
    send(404, { message: 'mock: unknown route' })
  })
})
await new Promise((r) => courier.listen(0, '127.0.0.1', r))
process.env.DIGYLOG_API_URL = `http://127.0.0.1:${courier.address().port}/api/v2/seller`
process.env.DIGYLOG_API_KEY = 'test-token'
process.env.DIGYLOG_NETWORK_ID = '15'
process.env.DIGYLOG_STORE = 'arine.ma'

// ── Intercept web-push ───────────────────────────────────────────────────────
const { default: webpush } = await import('web-push')
const keys = webpush.generateVAPIDKeys()
process.env.VAPID_PUBLIC_KEY = keys.publicKey
process.env.VAPID_PRIVATE_KEY = keys.privateKey
const pushed = []
webpush.sendNotification = async (_sub, payload) => {
  pushed.push(JSON.parse(payload))
  return { statusCode: 201 }
}
const settle = () => new Promise((r) => setTimeout(r, 300)) // pushes are fire-and-forget

const { prisma } = await import('../src/lib/prisma.js')
const { updateOrderStatus, createManualOrder } = await import('../src/services/admin/order.service.js')
const { syncShipment } = await import('../src/services/shipping/shipment.service.js')
const { shippingService, invalidateShippingCache } = await import('../src/services/shipping/index.js')
const { createManualOrderSchema } = await import('../src/validators/admin/order.validator.js')
const { courierStatusEnglish } = await import('../src/services/shipping/digylog-statuses.js')

let passed = 0
let failed = 0
function assertEqual(actual, expected, testName) {
  if (actual === expected) {
    console.log(`✅ PASS: ${testName} (expected ${expected}, got ${actual})`)
    passed++
  } else {
    console.error(`❌ FAIL: ${testName} (expected ${expected}, got ${actual})`)
    failed++
  }
}

const PHONE = '0633445566'
const PREFIX = 'PUSH-TEST-'
async function cleanup() {
  const orders = await prisma.order.findMany({ where: { phone: PHONE }, select: { id: true } })
  await prisma.stockMovement.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } })
  await prisma.order.deleteMany({ where: { phone: PHONE } })
  await prisma.customer.deleteMany({ where: { phone: PHONE } })
  await prisma.product.deleteMany({ where: { title: { startsWith: PREFIX } } })
  await prisma.notification.deleteMany({ where: { admin: { username: 'push_test_admin' } } })
  await prisma.admin.deleteMany({ where: { username: 'push_test_admin' } })
  await prisma.setting.deleteMany({ where: { key: { in: ['shipping.flat_fee', 'shipping.city_prices', 'shipping.active_provider'] } } })
  invalidateShippingCache()
}

try {
  await cleanup()
  console.log('Running status push suite...\n')

  assertEqual(courierStatusEnglish(4, 'Injoignable'), 'Unreachable', 'Courier status in English')
  assertEqual(courierStatusEnglish(45, 'Livrée *'), 'Delivered *', 'Driver mark "*" kept')
  assertEqual(courierStatusEnglish(999, 'Nouveau statut'), 'Nouveau statut', 'Unknown status keeps DIGYLOG label')

  await prisma.setting.create({ data: { key: 'shipping.flat_fee', value: '35' } })
  invalidateShippingCache()
  await shippingService.setActiveProvider('digylog')
  await prisma.stockSettings.upsert({ where: { id: 1 }, update: { stockManagementEnabled: true, allowOverselling: false }, create: { id: 1, stockManagementEnabled: true } })
  const category = await prisma.category.upsert({ where: { slug: 'push-test' }, update: {}, create: { name: 'push test', slug: 'push-test' } })
  const book = await prisma.product.create({
    data: { title: `${PREFIX}book`, author: 'a', categoryId: category.id, price: 100, costPrice: 50, trackStock: true, currentStock: 20 },
  })
  const admin = await prisma.admin.create({
    data: { username: 'push_test_admin', email: 'push_test_admin@test.local', name: 'Push', passwordHash: 'x', role: 'SUPER_ADMIN' },
  })
  await prisma.adminPushSubscription.create({
    data: { adminId: admin.id, endpoint: 'https://push.test.local/device-1', p256dh: 'p', auth: 'a' },
  })
  // Only the test subscription counts (other admins in the test DB may have some).
  const mine = (n) => pushed.slice(n)

  // ── Order typed by hand (panel or AI) ──
  let n = pushed.length
  const order = await createManualOrder(
    createManualOrderSchema.parse({ fullName: 'Youssef Push', phone: PHONE, city: 'Fes', source: 'WHATSAPP', status: 'PENDING', items: [{ productId: book.id, quantity: 1 }] }),
    admin
  )
  await settle()
  let p = mine(n).find((x) => x.data?.orderId === order.id)
  assertEqual(p?.title, `Order #${order.orderNumber}`, 'Typed order notified like a site order')
  assertEqual(p?.body, `${order.total} DH`, 'Same body as a site order (total)')
  assertEqual(p?.data?.type, 'NEW_ORDER', 'Counts as a new order (app badge)')
  assertEqual(p?.data?.url, `/orders/${order.id}`, 'Tap opens the order')
  const bell = await prisma.notification.findFirst({ where: { adminId: admin.id, orderId: order.id, type: 'NEW_ORDER' } })
  assertEqual(Boolean(bell), true, 'Bell notification in the admin, like a site order')

  // ── Status changed in the panel: CONFIRMED registers the parcel first ──
  n = pushed.length
  await updateOrderStatus(order.id, 'CONFIRMED', admin.id)
  await settle()
  const tracking = (await prisma.shipment.findUnique({ where: { orderId: order.id } }))?.tracking
  p = mine(n).find((x) => x.data?.orderId === order.id)
  assertEqual(p?.title, `${order.orderNumber} · Confirmed`, 'Panel status change notified in English')
  assertEqual(Boolean(tracking) && p?.body === `Youssef Push · ${tracking}`, true, 'Fresh courier tracking included')

  n = pushed.length
  await updateOrderStatus(order.id, 'CONFIRMED', admin.id)
  await settle()
  assertEqual(mine(n).filter((x) => x.data?.orderId === order.id).length, 0, 'Same status again → no notification')

  // ── Courier changes, however small ──
  Object.assign(parcels.get(tracking), { statusId: 4, status: 'Injoignable' })
  n = pushed.length
  await syncShipment(tracking, { motif: 'Client ne répond pas' })
  await settle()
  p = mine(n).find((x) => x.data?.orderId === order.id)
  assertEqual(p?.title, `${order.orderNumber} · Unreachable`, 'Small courier change notified')
  assertEqual(p?.body, `Youssef Push · ${tracking}\nReason: Client ne répond pas`, 'Courier reason on its own line')

  n = pushed.length
  await syncShipment(tracking) // the 15-minute sync finds nothing new
  await settle()
  assertEqual(mine(n).filter((x) => x.data?.orderId === order.id).length, 0, 'Unchanged parcel → no notification')

  Object.assign(parcels.get(tracking), { statusId: 6, status: 'Livrée' })
  n = pushed.length
  await syncShipment(tracking)
  await settle()
  const delivered = mine(n).filter((x) => x.data?.orderId === order.id)
  assertEqual(delivered.length, 1, 'Delivery → exactly one notification (no duplicate for the store status)')
  assertEqual(delivered[0]?.title, `${order.orderNumber} · Delivered`, 'Delivered in English')
  assertEqual((await prisma.order.findUnique({ where: { id: order.id } })).status, 'DELIVERED', 'Order moved to DELIVERED')

  const tags = pushed.filter((x) => x.data?.orderId === order.id).map((x) => x.tag)
  assertEqual(new Set(tags).size, tags.length, 'Each notification kept separately (unique tags)')

  // ── No subscription or no VAPID: silent, nothing breaks ──
  await prisma.adminPushSubscription.deleteMany({ where: { adminId: admin.id } })
  const r = await updateOrderStatus(order.id, 'RETURNED', admin.id).then(() => 'ok', (e) => e.message)
  assertEqual(r, 'ok', 'Status change works without any phone subscribed')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await settle()
  await cleanup().catch(() => {})
  await prisma.$disconnect()
  courier.close()
}

console.log(`\nResults: ${passed} passed, ${failed} failed.`)
process.exit(failed > 0 ? 1 : 0)
