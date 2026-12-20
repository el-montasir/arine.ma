// Integration test for the short order numbers (AR-XXXX) on new orders.
// Older orders keep AR-YYYYMMDD-XXXX and must still be found.
// Writes and deletes its own data only — refuses to run unless DATABASE_URL
// names a test database.
//
//   DATABASE_URL=postgresql://…/arine_sadaqa_test node scripts/test-order-number-postgres.mjs

if (!/test/i.test(process.env.DATABASE_URL || '')) {
  console.error('Refusing to run: DATABASE_URL must point to a database whose name contains "test".')
  process.exit(1)
}
process.env.DIGYLOG_API_KEY = '' // never reach a courier from this test

const { prisma } = await import('../src/lib/prisma.js')
const { generateOrderNumber, freeOrderNumber, ORDER_NUMBER_RE } = await import('../src/utils/order-number.js')
const { createOrder, findOrder } = await import('../src/services/order.service.js')
const { createManualOrder } = await import('../src/services/admin/order.service.js')
const { createManualOrderSchema } = await import('../src/validators/admin/order.validator.js')
const { getOrderParamsSchema } = await import('../src/validators/order.validator.js')
const { default: app } = await import('../src/app.js')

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

const PHONE = '0644556677'
const PREFIX = 'ORDERNUM-TEST-'
const OLD_NUMBER = 'AR-20261219-1311'
async function cleanup() {
  const orders = await prisma.order.findMany({ where: { phone: PHONE }, select: { id: true } })
  await prisma.notification.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } })
  await prisma.stockMovement.deleteMany({ where: { orderId: { in: orders.map((o) => o.id) } } })
  await prisma.order.deleteMany({ where: { phone: PHONE } })
  await prisma.customer.deleteMany({ where: { phone: PHONE } })
  await prisma.product.deleteMany({ where: { title: { startsWith: PREFIX } } })
}

const web = app.listen(0, '127.0.0.1')
await new Promise((r) => web.once('listening', r))
const base = `http://127.0.0.1:${web.address().port}`

try {
  await cleanup()
  console.log('Running order number suite...\n')

  // ── Format ──
  const samples = Array.from({ length: 5000 }, () => generateOrderNumber())
  assertEqual(samples.every((n) => /^AR-[A-Z2-9]{4}$/.test(n)), true, 'Format AR- + 4 characters')
  assertEqual(samples.some((n) => /[01OIL]/.test(n.slice(3))), false, 'Never 0, O, 1, I or L')
  assertEqual(new Set(samples.map((n) => n.slice(3))).size > 4900, true, 'Random (few repeats in 5000)')
  assertEqual(samples.every((n) => ORDER_NUMBER_RE.test(n)), true, 'New numbers pass the lookup pattern')
  assertEqual(ORDER_NUMBER_RE.test(OLD_NUMBER), true, 'Old numbers still pass the lookup pattern')
  assertEqual(getOrderParamsSchema.parse({ orderNumber: ' ar-4tb8 ' }).orderNumber, 'AR-4TB8', 'Lookup accepts lowercase')

  const category = await prisma.category.upsert({ where: { slug: 'ordernum-test' }, update: {}, create: { name: 'ordernum test', slug: 'ordernum-test' } })
  const book = await prisma.product.create({ data: { title: `${PREFIX}book`, author: 'a', categoryId: category.id, price: 100, costPrice: 50 } })

  // ── Every new order gets the short number ──
  const site = await createOrder({
    fullName: 'Client Site', phone: PHONE, city: 'Fes', address: 'Rue 1', paymentMethod: 'CASH_ON_DELIVERY',
    items: [{ productId: book.id, quantity: 1 }], packages: [],
  })
  assertEqual(/^AR-[A-HJKMNP-Z2-9]{4}$/.test(site.orderNumber), true, `Website order: ${site.orderNumber}`)
  const typed = await createManualOrder(
    createManualOrderSchema.parse({ fullName: 'Client Admin', phone: PHONE, city: 'Fes', source: 'WHATSAPP', status: 'PENDING', items: [{ productId: book.id, quantity: 1 }] }),
    null
  )
  assertEqual(/^AR-[A-HJKMNP-Z2-9]{4}$/.test(typed.orderNumber), true, `Admin / Claude order: ${typed.orderNumber}`)

  // ── An order with the old format (as already in production) ──
  const old = await prisma.order.create({
    data: { orderNumber: OLD_NUMBER, fullName: 'Client Ancien', phone: PHONE, city: 'Fes', address: 'Rue 2', subtotal: 100, shipping: 20, total: 120 },
  })

  // ── Lookups: both formats, any case ──
  assertEqual((await findOrder(site.orderNumber.toLowerCase()))?.id, site.id, 'Tracking finds a new number typed in lowercase')
  assertEqual((await findOrder(` ${OLD_NUMBER} `))?.id, old.id, 'Tracking finds an old number')
  assertEqual((await findOrder(OLD_NUMBER.toLowerCase()))?.id, old.id, 'Tracking finds an old number in lowercase')
  let r = await fetch(`${base}/api/orders/${site.orderNumber.toLowerCase()}`)
  assertEqual(r.status, 200, 'Tracking page API: new number, lowercase')
  r = await fetch(`${base}/api/orders/${OLD_NUMBER}`)
  assertEqual(r.status, 200, 'Tracking page API: old number')
  assertEqual((await r.json()).order?.orderNumber, OLD_NUMBER, 'Old order keeps its number')

  // ── A taken number is skipped ──
  const fakeDb = {
    order: {
      calls: 0,
      async findUnique() {
        this.calls += 1
        return this.calls < 3 ? { id: 1 } : null // first two candidates "taken"
      },
    },
  }
  const free = await freeOrderNumber(fakeDb)
  assertEqual(fakeDb.order.calls, 3, 'Taken numbers are skipped')
  assertEqual(ORDER_NUMBER_RE.test(free), true, 'A free number is returned')

  const unchanged = await prisma.order.findUnique({ where: { id: old.id } })
  assertEqual(unchanged.orderNumber, OLD_NUMBER, 'Old order untouched')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await cleanup().catch((e) => console.error('cleanup:', e.message))
  await prisma.$disconnect()
  web.close()
}

console.log(`\nResults: ${passed} passed, ${failed} failed.`)
process.exit(failed > 0 ? 1 : 0)
