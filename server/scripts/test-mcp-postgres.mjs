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
  await prisma.activityLog.deleteMany({ where: { actor: { email: { in: [OWNER, LIMITED] } } } })
  await prisma.stockMovement.deleteMany({ where: { product: { title: { startsWith: 'MCP Test' } } } })
  await prisma.packageItem.deleteMany({ where: { package: { title: { startsWith: 'MCP Test' } } } })
  await prisma.package.deleteMany({ where: { title: { startsWith: 'MCP Test' } } })
  await prisma.product.deleteMany({ where: { title: { startsWith: 'MCP Test' } } })
  await prisma.category.deleteMany({ where: { slug: 'mcp-test-cat' } })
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
    body: JSON.stringify({ name: 'Claude Desktop' }),
  }).then((r) => r.json())
  const key = created.data?.key
  assertEqual(typeof key === 'string' && key.startsWith('arine_'), true, 'Key created and shown once')
  const stored = await prisma.apiToken.findFirst({ where: { adminId: owner.id } })
  assertEqual(stored.tokenHash !== key && stored.tokenHash.length, 64, 'Only the SHA-256 hash is stored')
  const listed = await fetch(`${base}/api/admin/api-keys`, { headers: { Cookie: cookie } }).then((r) => r.json())
  assertEqual(listed.data.length === 1 && listed.data[0].key === undefined, true, 'Key list never returns the key')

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
  assertEqual(tools.length, 15, 'MCP lists 15 tools')
  assertEqual(tools.some((t) => /delete/i.test(t.name)), false, 'No delete tool')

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

  // ── A key never exceeds its admin's own permissions ──
  const limitedKey = (await createApiKey(limited.id, 'Viewer key')).key
  assertEqual((await call(limitedKey, 'search_books', { search: 'MCP' })).isError, false, 'Limited admin key can read books')
  const denied = await call(limitedKey, 'create_book', { title: 'MCP Test Nope', categoryId: cat.id, price: 10 })
  assertEqual(denied.isError && /PERMISSION_DENIED/.test(denied.text), true, 'Limited admin key cannot add books')
  assertEqual((await call(limitedKey, 'list_orders')).isError, true, 'Limited admin key cannot read orders')

  // ── Revoking and disabling cut access at once ──
  const del = await fetch(`${base}/api/admin/api-keys/${stored.id}`, { method: 'DELETE', headers: { Cookie: cookie } })
  assertEqual(del.status, 200, 'Key revoked')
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
