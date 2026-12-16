// Integration test for AI keys and the MCP endpoint.
// Writes and deletes data — refuses to run unless DATABASE_URL names a test DB.
//
//   DATABASE_URL=postgresql://…/arine_sadaqa_test node scripts/test-mcp-postgres.mjs

if (!/test/i.test(process.env.DATABASE_URL || '')) {
  console.error('Refusing to run: DATABASE_URL must point to a database whose name contains "test".')
  process.exit(1)
}

const { prisma } = await import('../src/lib/prisma.js')
const { default: app } = await import('../src/app.js')
const { hashPassword } = await import('../src/utils/password.js')
const { createApiKey } = await import('../src/lib/api-token.js')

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
const base = `http://127.0.0.1:${web.address().port}`

const PASSWORD = 'mcp-test-password-1'
const OWNER = 'mcp_owner@test.local'
const LIMITED = 'mcp_limited@test.local'
let rpcId = 0
const BASIC = [
  'DASHBOARD_VIEW', 'PRODUCTS_VIEW', 'PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PACKAGES_VIEW', 'PACKAGES_CREATE',
  'PACKAGES_UPDATE', 'CATEGORIES_VIEW', 'ORDERS_VIEW', 'CUSTOMERS_VIEW', 'FINANCE_VIEW', 'STOCK_VIEW', 'STOCK_ADJUST',
]

async function rpc(key, method, params = {}) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
}
async function call(key, name, args = {}) {
  const { json } = await rpc(key, 'tools/call', { name, arguments: args })
  const r = json?.result
  if (!r) return { isError: true, data: null, text: json?.error?.message || 'no result' }
  const text = r?.content?.[0]?.text ?? ''
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  return { isError: Boolean(r?.isError), data, text }
}
const adminFetch = (key, method, path, body) =>
  fetch(`${base}/api/admin${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })

async function cleanup() {
  const testOrders = await prisma.order.findMany({ where: { fullName: 'Youssef Test' }, select: { id: true } })
  const ids = testOrders.map((x) => x.id)
  if (ids.length) {
    await prisma.stockMovement.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {})
    await prisma.orderProfit.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {})
    await prisma.shipment.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {})
    await prisma.orderItem.deleteMany({ where: { orderId: { in: ids } } })
    await prisma.order.deleteMany({ where: { id: { in: ids } } })
  }
  await prisma.activityLog.deleteMany({ where: { actor: { email: { in: [OWNER, LIMITED] } } } })
  await prisma.stockMovement.deleteMany({ where: { product: { title: { startsWith: 'MCP Test' } } } })
  await prisma.packageItem.deleteMany({ where: { package: { title: { startsWith: 'MCP Test' } } } })
  await prisma.package.deleteMany({ where: { title: { startsWith: 'MCP Test' } } })
  await prisma.product.deleteMany({ where: { title: { startsWith: 'MCP Test' } } })
  await prisma.category.deleteMany({ where: { slug: { in: ['mcp-test-cat', 'mcp-test-cat-2'] } } })
  await prisma.admin.deleteMany({ where: { email: { in: [OWNER, LIMITED] } } })
}

try {
  await cleanup()
  console.log('Running MCP suite...\n')

  const passwordHash = await hashPassword(PASSWORD)
  const owner = await prisma.admin.create({
    data: { username: OWNER, email: OWNER, name: 'Owner', passwordHash, role: 'SUPER_ADMIN' },
  })
  const limited = await prisma.admin.create({
    data: { username: LIMITED, email: LIMITED, name: 'Viewer', passwordHash, role: 'ADMIN', permissions: ['PRODUCTS_VIEW'] },
  })
  const cat = await prisma.category.create({ data: { name: 'MCP Test Category', slug: 'mcp-test-cat' } })

  // ── Keys are managed from a real login only ──
  const login = await fetch(`${base}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: OWNER, password: PASSWORD }),
  })
  assertEqual(login.status, 200, 'Owner logs in')
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const created = await fetch(`${base}/api/admin/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Claude Desktop', scopes: BASIC }),
  }).then((r) => r.json())
  const key = created.data?.key
  assertEqual(typeof key === 'string' && key.startsWith('arine_'), true, 'Key created and shown once')
  const stored = await prisma.apiToken.findFirst({ where: { adminId: owner.id } })
  assertEqual(stored.tokenHash !== key && stored.tokenHash.length, 64, 'Only the SHA-256 hash is stored')
  const listed = await fetch(`${base}/api/admin/api-keys`, { headers: { Cookie: cookie } }).then((r) => r.json())
  assertEqual(listed.data.length === 1 && listed.data[0].key === undefined, true, 'Key list never returns the key')
  assertEqual(listed.data[0].scopes.length, BASIC.length, 'Key keeps the chosen permissions')
  const offered = listed.groups.flatMap((g) => g.permissions)
  assertEqual(offered.includes('ORDERS_DELETE') && !offered.some((p) => /ADMIN_USERS|SECURITY/.test(p)), true, 'Offered: everything except team and security')
  const sneaky = await fetch(`${base}/api/admin/api-keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'x', scopes: ['ADMIN_USERS_CREATE'] }),
  })
  assertEqual(sneaky.status, 400, 'Team permission cannot be given to a key')

  // ── What a key may and may not do on the admin API ──
  assertEqual((await adminFetch(key, 'GET', '/products')).status, 200, 'Key can read books')
  assertEqual((await adminFetch(key, 'GET', '/api-keys')).status, 403, 'Key cannot list keys')
  assertEqual((await adminFetch(key, 'POST', '/api-keys', { name: 'x' })).status, 403, 'Key cannot create keys')
  assertEqual((await adminFetch(key, 'POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'x' })).status, 403, 'Key cannot change the password')
  assertEqual((await adminFetch(key, 'GET', '/users')).status, 403, 'Key cannot see the admin team')
  assertEqual((await adminFetch(key, 'DELETE', `/products/1`)).status, 403, 'Key cannot delete books')
  assertEqual((await adminFetch(key, 'PATCH', '/orders/1/status', { status: 'CANCELLED' })).status, 403, 'Key cannot change orders')
  assertEqual((await adminFetch(key, 'PATCH', '/stock/settings', { allowOverselling: true })).status, 403, 'Key cannot change stock settings')
  assertEqual((await adminFetch('arine_notarealkey', 'GET', '/products')).status, 401, 'Unknown key rejected')

  // ── MCP protocol ──
  assertEqual((await rpc(null, 'tools/list')).status, 401, 'MCP without a key → 401')
  const init = await rpc(key, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  })
  assertEqual(init.json?.result?.serverInfo?.name, 'arine-admin', 'MCP initialize')
  const tools = (await rpc(key, 'tools/list')).json?.result?.tools || []
  assertEqual(tools.length, 17, 'MCP lists the 17 tools this key may use')
  assertEqual(tools.some((t) => t.name === 'update_order_status'), false, 'No order tool without the permission')
  const eps = (await call(key, 'list_admin_endpoints')).data
  assertEqual(eps.some((e) => e.method === 'DELETE'), false, 'Endpoint list has no delete for this key')
  const prodEps = (await call(key, 'list_admin_endpoints', { section: 'products' })).data
  assertEqual(prodEps.some((e) => e.path === '/products' && e.method === 'POST' && e.body), true, 'Section list includes body schemas')
  const viaGeneric = await call(key, 'admin_request', { method: 'DELETE', path: '/products/1' })
  assertEqual(viaGeneric.isError && /PERMISSION_DENIED/.test(viaGeneric.text), true, 'admin_request cannot exceed the key')
  const pathTrick = await call(key, 'admin_request', { method: 'GET', path: '/../users' })
  assertEqual(pathTrick.isError, true, 'admin_request rejects path tricks')

  const cats = await call(key, 'list_categories')
  assertEqual(cats.data.some((c) => c.id === cat.id), true, 'list_categories')

  const made = await call(key, 'create_book', { title: 'MCP Test Book', author: 'Author', categoryId: cat.id, price: 90, oldPrice: 120, costPrice: 50 })
  assertEqual(made.isError, false, 'create_book ok')
  assertEqual(made.data.price, 90, 'create_book price')
  const bookId = made.data.id

  const bad = await call(key, 'create_book', { title: 'MCP Test Bad', categoryId: 999999, price: 10 })
  assertEqual(bad.isError, true, 'create_book with unknown category is refused')

  const upd = await call(key, 'update_book', { id: bookId, price: 85 })
  assertEqual(upd.data.price, 85, 'update_book changes only the price')
  assertEqual(upd.data.author, 'Author', 'update_book keeps other fields')

  const found = await call(key, 'search_books', { search: 'MCP Test' })
  assertEqual(found.data.books.some((b) => b.id === bookId), true, 'search_books finds it')

  const stock = await call(key, 'set_stock', { productId: bookId, newStock: 7, reason: 'RESTOCK', note: 'via test' })
  assertEqual(stock.isError, false, 'set_stock ok')
  const after = await prisma.product.findUnique({ where: { id: bookId } })
  assertEqual(after.currentStock, 7, 'Stock saved')
  const move = await prisma.stockMovement.findFirst({ where: { productId: bookId } })
  assertEqual(Boolean(move), true, 'Stock movement recorded')

  const pkg = await call(key, 'create_package', { title: 'MCP Test Pack', price: 150, bookIds: [bookId] })
  assertEqual(pkg.data.books?.length, 1, 'create_package with its book')
  const pkg2 = await call(key, 'update_package', { id: pkg.data.id, price: 140 })
  assertEqual(pkg2.data.price, 140, 'update_package')

  assertEqual((await call(key, 'list_orders', { limit: 5 })).isError, false, 'list_orders')
  assertEqual((await call(key, 'get_dashboard')).isError, false, 'get_dashboard')
  assertEqual((await call(key, 'get_stock', { filter: 'all' })).isError, false, 'get_stock')
  assertEqual((await call(key, 'get_profit')).isError, false, 'get_profit')
  assertEqual((await call(key, 'get_visitors', { range: 'today' })).isError, false, 'get_visitors')

  const log = await prisma.activityLog.findFirst({ where: { actorId: owner.id, action: 'PRODUCT_CREATED' } })
  assertEqual(log?.actorName, 'Owner (AI: Claude Desktop)', 'Activity log names the AI key')

  // ── Pasted order: same title, two editions; one book not on the site ──
  await prisma.product.update({ where: { id: bookId }, data: { publisher: 'دار عطاءات العلم' } })
  const twin = await prisma.product.create({
    data: { title: 'MCP Test Book', author: 'Author', categoryId: cat.id, price: 70, publisher: 'دار البحث العلمي', costPrice: 40 },
  })
  const byEdition = await call(key, 'search_books', { search: 'mcp test book', publisher: 'عطاءات العلم' })
  assertEqual(byEdition.data.books.length === 1 && byEdition.data.books[0].id === bookId, true, 'search_books picks the edition by publisher')
  assertEqual(byEdition.data.books[0].publisher, 'دار عطاءات العلم', 'search_books shows the publisher')
  const noOrderTools = (await rpc(key, 'tools/list')).json?.result?.tools || []
  assertEqual(noOrderTools.some((t) => t.name === 'create_order'), false, 'No create_order without the permission')

  const widen = await fetch(`${base}/api/admin/api-keys/${stored.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ scopes: [...BASIC, 'PRODUCTS_DELETE', 'ORDERS_STATUS_UPDATE', 'ORDERS_CREATE', 'CATEGORIES_CREATE'] }),
  })
  assertEqual(widen.status, 200, 'Key permissions updated')
  const tools2 = (await rpc(key, 'tools/list')).json?.result?.tools || []
  assertEqual(tools2.some((t) => t.name === 'update_order_status'), true, 'Order tool appears after granting it')
  const stockBefore = (await prisma.product.findUnique({ where: { id: bookId } })).currentStock
  const made2 = await call(key, 'create_order', {
    fullName: 'Youssef Test',
    phone: '0612345678',
    city: 'Fes',
    address: 'Rue 1',
    items: [{ bookId, quantity: 2 }, { bookId: twin.id, quantity: 1, price: 65 }],
    customItems: [{ title: 'كتاب من خارج الموقع', quantity: 1, price: 60, costPrice: 35 }],
    shippingFee: 20,
  })
  assertEqual(made2.isError, false, 'create_order ok')
  const o = made2.data
  assertEqual(o.status, 'PENDING', 'Order created as PENDING')
  assertEqual(o.source, 'WHATSAPP', 'Source defaults to WhatsApp')
  assertEqual(o.subtotal, 85 * 2 + 65 + 60, 'Site price by default, typed price when given')
  assertEqual(o.total, 85 * 2 + 65 + 60 + 20, 'Total includes the shipping fee')
  assertEqual(o.items.find((i) => !i.onSite)?.title, 'كتاب من خارج الموقع', 'Off-site book kept by name')
  assertEqual(o.trackingUrl.endsWith(`/track-order?num=${o.orderNumber}`), true, 'Tracking link returned')
  assertEqual(typeof o.profit, 'number', 'Profit returned')
  assertEqual((await prisma.product.findUnique({ where: { id: bookId } })).currentStock, stockBefore, 'PENDING does not touch stock')
  const conf = await call(key, 'update_order_status', { orderNumber: o.orderNumber, status: 'CONFIRMED' })
  assertEqual(conf.isError ? conf.text : conf.data.status, 'CONFIRMED', 'Status changed by order number')
  assertEqual(conf.data?.trackingUrl, o.trackingUrl, 'Full order returned after the change')
  assertEqual((await prisma.product.findUnique({ where: { id: bookId } })).currentStock, stockBefore - 2, 'CONFIRMED takes the books out of stock')
  const created3 = await prisma.order.findUnique({ where: { orderNumber: o.orderNumber } })
  assertEqual(created3.createdByAdminId, owner.id, 'Order is attributed to the key owner')
  const log2 = await prisma.activityLog.findFirst({ where: { action: 'ORDER_CREATED_MANUAL', resourceId: String(created3.id) } })
  assertEqual(log2?.actorName, 'Owner (AI: Claude Desktop)', 'Order creation logged as the AI key')
  const paidAi = await call(key, 'create_order', { fullName: 'Youssef Test', phone: '0612345678', city: 'Fes', items: [{ bookId, quantity: 1 }], shippingFee: 20, paid: true })
  assertEqual(paidAi.data?.paid === true && paidAi.data?.driverCollects === 0, true, 'Claude can mark an order as already paid')
  assertEqual(paidAi.data?.total, 85 + 20, 'Paid order keeps its real total')
  assertEqual(o.paid === false && o.driverCollects === o.total, true, 'Cash on delivery by default')
  const badItem = await call(key, 'create_order', { fullName: 'X Y', phone: '0612345678', items: [{ quantity: 1 }] })
  assertEqual(badItem.isError, true, 'create_order rejects an item without book or bundle')

  const newCat = await call(key, 'admin_request', { method: 'POST', path: '/categories', body: { name: 'MCP Test Cat 2', slug: 'mcp-test-cat-2' } })
  assertEqual(newCat.isError, false, 'admin_request can create a category once allowed')
  const throwaway = await call(key, 'create_book', { title: 'MCP Test Throwaway', categoryId: cat.id, price: 5 })
  const del = await call(key, 'admin_request', { method: 'DELETE', path: `/products/${throwaway.data.id}` })
  assertEqual(del.isError, false, 'admin_request can delete once allowed')
  assertEqual(await prisma.product.count({ where: { id: throwaway.data.id } }), 0, 'Book really deleted')
  const changeLog = await prisma.activityLog.findFirst({ where: { actorId: owner.id, action: 'API_KEY_UPDATED' } })
  assertEqual(changeLog?.details?.added?.includes('PRODUCTS_DELETE'), true, 'Permission change is logged')
  const narrow = await fetch(`${base}/api/admin/api-keys/${stored.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ scopes: ['PRODUCTS_VIEW'] }),
  })
  assertEqual(narrow.status, 200, 'Key narrowed to read books only')
  const tools3 = (await rpc(key, 'tools/list')).json?.result?.tools || []
  assertEqual(tools3.map((t) => t.name).sort().join(','), 'admin_request,get_book,list_admin_endpoints,search_books', 'Only book reading tools left')

  // ── A key never exceeds its admin's own permissions ──
  const limitedKey = (await createApiKey(limited.id, 'Viewer key', ['PRODUCTS_VIEW', 'PRODUCTS_CREATE', 'ORDERS_VIEW'])).key
  assertEqual((await call(limitedKey, 'search_books', { search: 'MCP' })).isError, false, 'Limited admin key can read books')
  const denied = await call(limitedKey, 'create_book', { title: 'MCP Test Nope', categoryId: cat.id, price: 10 })
  assertEqual(denied.isError, true, 'Limited admin key cannot add books (tool hidden)')
  const deniedRaw = await adminFetch(limitedKey, 'POST', '/products', { title: 'MCP Test Nope', categoryId: cat.id, price: 10 })
  assertEqual(deniedRaw.status, 403, 'Limited admin key refused on the API too')
  assertEqual((await call(limitedKey, 'list_orders')).isError, true, 'Limited admin key cannot read orders')

  // ── Revoking and disabling cut access at once ──
  const revoke = await fetch(`${base}/api/admin/api-keys/${stored.id}`, { method: 'DELETE', headers: { Cookie: cookie } })
  assertEqual(revoke.status, 200, 'Key revoked')
  assertEqual((await rpc(key, 'tools/list')).status, 401, 'Revoked key → 401 on MCP')
  assertEqual((await adminFetch(key, 'GET', '/products')).status, 401, 'Revoked key → 401 on admin API')
  await prisma.admin.update({ where: { id: limited.id }, data: { isActive: false } })
  assertEqual((await rpc(limitedKey, 'tools/list')).status, 401, 'Key of a disabled admin → 401')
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
