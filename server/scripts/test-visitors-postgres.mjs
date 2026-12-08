// Integration test for store visitor tracking (live map + reports).
// Writes and deletes data — refuses to run unless DATABASE_URL names a test DB.
//
//   DATABASE_URL=postgresql://…/arine_sadaqa_test node scripts/test-visitors-postgres.mjs

if (!/test/i.test(process.env.DATABASE_URL || '')) {
  console.error('Refusing to run: DATABASE_URL must point to a database whose name contains "test".')
  process.exit(1)
}
process.env.TRUST_PROXY = '1'

const { prisma } = await import('../src/lib/prisma.js')
const { default: app } = await import('../src/app.js')
const { getLiveVisitors, resolveRange, getVisitorReport, sourceOf, deviceOf } = await import('../src/services/analytics/visitors.service.js')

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

const web = app.listen(0, '127.0.0.1')
await new Promise((r) => web.once('listening', r))
const url = `http://127.0.0.1:${web.address().port}/api/live/ping`
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36'
const ping = (body, ip, ua = PHONE_UA) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Forwarded-For': ip, 'User-Agent': ua }, body: JSON.stringify(body) })

try {
  await prisma.siteSession.deleteMany({})
  await prisma.siteItemView.deleteMany({})
  console.log('Running visitors suite...\n')

  assertEqual(sourceOf('ig', ''), 'instagram', 'utm ig → instagram')
  assertEqual(sourceOf('', 'https://l.facebook.com/x'), 'facebook', 'facebook referrer')
  assertEqual(sourceOf('', 'https://arine.ma/shop', 'arine.ma'), 'direct', 'own site referrer → direct')
  assertEqual(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile'), 'mobile', 'iPhone → mobile')
  assertEqual(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop', 'Windows → desktop')

  // Visitor A in Fes from Instagram views a book, adds to cart, checks out.
  const A = { v: 'visitorAAAA1', s: 'sessionAAAA1' }
  let r = await ping({ ...A, e: 'view', p: '/book/7', k: 'book', id: 7, title: 'رياض الصالحين', src: 'ig' }, '105.158.40.1')
  assertEqual(r.status, 204, 'Ping accepted')
  await ping({ ...A, e: 'beat', p: '/book/7', k: 'book' }, '105.158.40.1')
  await ping({ ...A, e: 'cart', p: '/book/7', k: 'book' }, '105.158.40.1')
  await ping({ ...A, e: 'view', p: '/checkout', k: 'checkout' }, '105.158.40.1')
  await ping({ ...A, e: 'checkout', p: '/checkout', k: 'checkout' }, '105.158.40.1')

  // Visitor B in Rabat on a desktop, direct.
  const B = { v: 'visitorBBBB1', s: 'sessionBBBB1' }
  await ping({ ...B, e: 'view', p: '/', k: 'home' }, '196.200.131.1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')
  await ping({ ...B, e: 'view', p: '/book/7', k: 'book', id: 7 }, '196.200.131.1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')

  // Bot and garbage are ignored.
  await ping({ v: 'botvisitor1', s: 'botsession1', e: 'view', p: '/' }, '8.8.8.8', 'Googlebot/2.1')
  await ping({ v: 'x', s: '<script>', e: 'view' }, '8.8.8.8')
  r = await fetch(url, { method: 'POST', body: 'not json', headers: { 'Content-Type': 'text/plain' } })
  assertEqual(r.status, 204, 'Bad body answered quietly')

  const liveNow = getLiveVisitors()
  assertEqual(liveNow.online, 2, 'Two people online (bot and garbage ignored)')
  const a = liveNow.visitors.find((v) => v.city === 'Fes')
  assertEqual(Boolean(a), true, 'Visitor A located in Fes from the IP')
  assertEqual(a?.kind, 'checkout', 'Visitor A is on the checkout')
  assertEqual(a?.source, 'instagram', 'Visitor A came from Instagram')
  assertEqual(typeof a?.lat === 'number', true, 'Live entry has map coordinates')
  assertEqual(liveNow.inCheckout, 1, 'One visitor in checkout')
  const b = liveNow.visitors.find((v) => v.city === 'Rabat')
  assertEqual(b?.title, null, 'Unknown book id → no title (never trusted from the page)')

  const rows = await prisma.siteSession.findMany({ orderBy: { id: 'asc' } })
  assertEqual(rows.length, 2, 'Two sessions stored')
  const rowA = rows.find((x) => x.id === A.s)
  assertEqual(rowA.pageviews, 2, 'Session A: 2 page views (beats not counted)')
  assertEqual(rowA.addedToCart && rowA.reachedCheckout, true, 'Session A: cart and checkout flags')
  assertEqual(rowA.city, 'Fes', 'Only the city is stored')
  assertEqual(Object.keys(rowA).some((k) => /ip/i.test(k)), false, 'No IP column stored')

  const report = await getVisitorReport(await resolveRange('today'))
  assertEqual(report.totals.visitors, 2, 'Report: 2 visitors today')
  assertEqual(report.totals.carts, 1, 'Report: 1 added to cart')
  assertEqual(report.totals.checkouts, 1, 'Report: 1 reached checkout')
  assertEqual(report.topItems[0]?.views, 2, 'Report: book #7 viewed twice')
  assertEqual(report.cities.length, 2, 'Report: two cities')
  assertEqual(report.sources.find((s) => s.key === 'instagram')?.sessions, 1, 'Report: one Instagram session')
  assertEqual(report.series.length >= 1, true, 'Report: hourly series')

  assertEqual((await resolveRange('custom', '2026-12-01', '2026-11-01')), null, 'Reversed custom range rejected')
  const month = await getVisitorReport(await resolveRange('month'))
  assertEqual(month.totals.visitors, 2, 'This month includes today')
} catch (err) {
  console.error(err)
  failed++
} finally {
  await prisma.siteSession.deleteMany({}).catch(() => {})
  await prisma.siteItemView.deleteMany({}).catch(() => {})
  await prisma.$disconnect()
  web.close()
}

console.log(`\nResults: ${passed} passed, ${failed} failed.`)
process.exit(failed > 0 ? 1 : 0)
