// MCP endpoint (POST /mcp) so an AI assistant can work on the admin panel.
//
// Auth: "Authorization: Bearer arine_…" key created in the admin panel
// (Security → AI keys), with the permissions its owner picked. Named tools
// appear only when the key may use them; list_admin_endpoints/admin_request
// reach any other admin route the key is allowed. Every tool calls the existing /api/admin routes over
// loopback with that same key, so validation, permissions, the key's route
// allowlist, stock rules, cache clearing and the activity log all apply
// exactly as they do for the panel itself.
import { Router } from 'express'
import { z } from 'zod'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { bearerKey, verifyApiKey, keyAllows } from '../lib/api-token.js'
import { endpointsFor } from '../lib/admin-catalog.js'
import { PERMISSIONS as P } from '../constants/permissions.js'

const router = Router()

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => bearerKey(req) || ipKeyGenerator(req.ip),
})

// ── Shaping: keep answers short so the assistant reads what matters ──────────

const book = (p) => ({
  id: p.id,
  title: p.title,
  publisher: p.publisher || null, // tells editions with the same title apart
  author: p.author || null,
  category: p.category?.name ?? p.category ?? null,
  categoryId: p.categoryId,
  price: p.price,
  oldPrice: p.oldPrice ?? null,
  costPrice: p.costPrice ?? null,
  availability: p.availability,
  stock: p.trackStock ? p.currentStock : 'not tracked',
  isNew: p.isNew,
  isPopular: p.isPopular,
})

const bookDetails = (p) => ({
  ...book(p),
  description: p.description ?? null,
  pages: p.pages ?? null,
  year: p.year ?? null,
  hasImage: Boolean(p.image),
  shippingMode: p.shippingMode ?? 'default',
  customShipping: p.customShipping ?? null,
})

const pack = (k) => ({
  id: k.id,
  title: k.title,
  price: k.price,
  oldPrice: k.oldPrice ?? null,
  costPrice: k.costPrice ?? null,
  availability: k.availability,
  books: (k.books || []).map((b) => ({ id: b.id, title: b.title, price: b.price })),
  description: k.description ?? null,
})

const order = (o) => ({
  id: o.id,
  orderNumber: o.orderNumber,
  status: o.status,
  customer: o.fullName,
  phone: o.phone,
  city: o.city,
  total: o.total,
  source: o.source,
  createdAt: o.createdAt,
})

const SITE_URL = (process.env.STOREFRONT_PUBLIC_URL || 'https://www.arine.ma').replace(/\/+$/, '')
const trackingUrl = (orderNumber) => `${SITE_URL}/track-order?num=${encodeURIComponent(orderNumber)}`

// Full order as the owner wants it back after creating or updating it.
const orderDetails = (o) => ({
  ...order(o),
  address: o.address || null,
  note: o.note || null,
  items: (o.items || []).map((i) => ({
    title: i.productTitle,
    onSite: Boolean(i.productId),
    quantity: i.quantity,
    unitPrice: i.unitPrice,
    total: i.totalPrice,
  })),
  bundles: (o.packageItems || []).map((i) => ({ title: i.packageTitle, quantity: i.quantity, unitPrice: i.unitPrice, total: i.totalPrice })),
  subtotal: o.subtotal,
  shippingFee: o.shipping,
  total: o.total,
  paid: o.paymentMethod === 'PREPAID',
  driverCollects: o.paymentMethod === 'PREPAID' ? 0 : o.total,
  profit: o.finance?.profit ?? null,
  profitIncomplete: (o.finance?.costUnknownItems ?? 0) > 0,
  trackingUrl: trackingUrl(o.orderNumber),
  delivery: o.shipment ? { status: o.shipment.statusLabel || null, courierTracking: o.shipment.tracking || null } : null,
})

// Arabic-friendly matching: ignore diacritics, tatweel and hamza/ta marbuta forms.
const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
const matchesAll = (text, query) => norm(query).split(' ').every((w) => norm(text).includes(w))

// ── Tools ─────────────────────────────────────────────────────────────────────

const BOOK_FIELDS = {
  title: z.string().min(1).max(200).describe('Book title (Arabic as shown on the store)'),
  author: z.string().max(200).optional(),
  categoryId: z.number().int().positive().describe('Use list_categories to find the id'),
  price: z.number().int().min(0).describe('Selling price in MAD (dirhams)'),
  oldPrice: z.number().int().min(0).nullable().optional().describe('Crossed-out price before discount, MAD'),
  costPrice: z.number().int().min(0).nullable().optional().describe('Purchase cost in MAD, used for profit'),
  description: z.string().max(5000).nullable().optional(),
  publisher: z.string().max(200).nullable().optional(),
  pages: z.number().int().positive().nullable().optional(),
  year: z.string().max(50).nullable().optional(),
  availability: z.enum(['in-stock', 'out-of-stock', 'pre-order']).optional(),
  isNew: z.boolean().optional(),
  isPopular: z.boolean().optional(),
}

const PACKAGE_FIELDS = {
  title: z.string().min(1).max(200),
  price: z.number().int().min(0).describe('Bundle selling price in MAD'),
  bookIds: z.array(z.number().int().positive()).min(1).describe('Book ids in the bundle (use search_books)'),
  oldPrice: z.number().int().min(0).nullable().optional().describe('Defaults to the sum of the book prices'),
  costPrice: z.number().int().min(0).nullable().optional(),
  description: z.string().max(5000).nullable().optional(),
  availability: z.enum(['in-stock', 'out-of-stock', 'pre-order']).optional(),
  isNew: z.boolean().optional(),
  isPopular: z.boolean().optional(),
}

// Which permission each named tool needs. A key only sees the tools it may use.
const TOOL_PERMISSION = {
  get_dashboard: P.DASHBOARD_VIEW,
  search_books: P.PRODUCTS_VIEW,
  get_book: P.PRODUCTS_VIEW,
  list_categories: P.CATEGORIES_VIEW,
  create_book: P.PRODUCTS_CREATE,
  update_book: P.PRODUCTS_UPDATE,
  list_packages: P.PACKAGES_VIEW,
  create_package: P.PACKAGES_CREATE,
  update_package: P.PACKAGES_UPDATE,
  get_stock: P.STOCK_VIEW,
  set_stock: P.STOCK_ADJUST,
  list_orders: P.ORDERS_VIEW,
  get_order: P.ORDERS_VIEW,
  update_order_status: P.ORDERS_STATUS_UPDATE,
  create_order: P.ORDERS_CREATE,
  get_profit: P.FINANCE_VIEW,
  get_visitors: P.DASHBOARD_VIEW,
}

// Order id from { id } or { orderNumber }.
async function orderIdOf(api, { id, orderNumber }) {
  if (id) return id
  if (!orderNumber) throw new Error('Give orderNumber or id')
  const rows = await api('GET', `/orders?search=${encodeURIComponent(orderNumber.trim())}`)
  const hit = rows.find((o) => o.orderNumber.toUpperCase() === orderNumber.trim().toUpperCase())
  if (!hit) throw new Error(`Order ${orderNumber} not found`)
  return hit.id
}

function buildServer(api, allows) {
  const server = new McpServer(
    { name: 'arine-admin', version: '1.2.0' },
    {
      instructions: [
        'Admin tools for Arine, an Arabic bookstore in Morocco. Prices are whole dirhams (MAD).',
        'This key only has the permissions its owner chose. Use the named tools first; for anything else call ' +
          'list_admin_endpoints, then admin_request.',
        'Orders pasted by the owner (name, phone, city, address, books): do it without asking for confirmation.',
        '1) Find each book with search_books (title + publisher when given; the owner names the edition by its ' +
          'publisher when titles repeat). A price written next to a book is its unit price; otherwise use the site price.',
        'If the owner says the customer already paid ("خالص", "مخلص"), set paid: true; otherwise leave it out.',
        '2) A book not on the site goes in customItems. If the owner gave no price for it, ask for that price only; ' +
          'if several site books match and no publisher was given, ask which edition. Ask nothing else.',
        '3) Call create_order (status PENDING), show a short summary, then ask which status: keep pending, ' +
          'confirmed, shipping or delivered.',
        '4) Call update_order_status with the answer and give back the order: number, items, totals, profit, ' +
          'customer tracking link and courier tracking number when there is one.',
        'Never delete anything unless the owner explicitly asks. Before creating a book, search first to avoid ' +
          'duplicates. Book photos are added in the admin panel.',
      ].join(' '),
    }
  )
  const read = { readOnlyHint: true, openWorldHint: false }
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  const tool = (name, description, inputSchema, annotations, run) => {
    if (TOOL_PERMISSION[name] && !allows(TOOL_PERMISSION[name])) return
    server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
      try {
        const data = await run(args)
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] }
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: err.message }] }
      }
    })
  }

  tool('get_dashboard', 'Store overview: sales, orders by status, recent orders, low stock.', {}, read, () =>
    api('GET', '/dashboard')
  )

  tool(
    'search_books',
    'Find books by title (and author), with each book\'s publisher so editions with the same title can be told ' +
      'apart. Pass the publisher separately when the owner names one (e.g. title "الداء والدواء", publisher "عطاءات العلم").',
    {
      search: z.string().max(100).optional().describe('Title or author words'),
      publisher: z.string().max(100).optional().describe('Publisher / edition, e.g. "دار عطاءات العلم"'),
      categoryId: z.number().int().positive().optional(),
      availability: z.enum(['in-stock', 'out-of-stock', 'pre-order']).optional(),
      limit: z.number().int().min(1).max(200).optional().describe('Default 50'),
    },
    read,
    async ({ search, publisher, categoryId, availability, limit = 50 }) => {
      const q = new URLSearchParams()
      if (categoryId) q.set('categoryId', String(categoryId))
      if (availability) q.set('availability', availability)
      let rows = await api('GET', `/products?${q}`)
      if (search) rows = rows.filter((p) => matchesAll(`${p.title} ${p.author || ''}`, search))
      if (publisher) rows = rows.filter((p) => matchesAll(p.publisher || '', publisher.replace(/^\s*(دار|مكتبة|مؤسسة)\s+/, '')))
      return { total: rows.length, books: rows.slice(0, limit).map(book) }
    }
  )

  tool('get_book', 'Full details of one book.', { id: z.number().int().positive() }, read, async ({ id }) =>
    bookDetails(await api('GET', `/products/${id}`))
  )

  tool('list_categories', 'Book categories with their ids.', {}, read, async () =>
    (await api('GET', '/categories')).map((c) => ({ id: c.id, name: c.name, slug: c.slug, books: c.count }))
  )

  tool(
    'create_book',
    'Add a new book to the store. Search first to avoid duplicates.',
    BOOK_FIELDS,
    write,
    async (args) => bookDetails(await api('POST', '/products', args))
  )

  tool(
    'update_book',
    'Change fields of an existing book (only the fields you pass are changed).',
    { id: z.number().int().positive(), ...Object.fromEntries(Object.entries(BOOK_FIELDS).map(([k, v]) => [k, v.optional()])) },
    write,
    async ({ id, ...fields }) => {
      if (!Object.keys(fields).length) throw new Error('Nothing to change')
      return bookDetails(await api('PUT', `/products/${id}`, fields))
    }
  )

  tool('list_packages', 'Book bundles (packages) with their books.', { search: z.string().max(100).optional() }, read, async ({ search }) =>
    (await api('GET', `/packages${search ? `?search=${encodeURIComponent(search)}` : ''}`)).map(pack)
  )

  tool('create_package', 'Create a book bundle.', PACKAGE_FIELDS, write, async (args) => pack(await api('POST', '/packages', args)))

  tool(
    'update_package',
    'Change an existing bundle (only the fields you pass). bookIds replaces the whole book list.',
    { id: z.number().int().positive(), ...Object.fromEntries(Object.entries(PACKAGE_FIELDS).map(([k, v]) => [k, v.optional()])) },
    write,
    async ({ id, ...fields }) => {
      if (!Object.keys(fields).length) throw new Error('Nothing to change')
      return pack(await api('PUT', `/packages/${id}`, fields))
    }
  )

  tool(
    'get_stock',
    'Stock levels. filter: all, in-stock, low-stock, out-of-stock, not-tracked.',
    {
      filter: z.enum(['all', 'in-stock', 'low-stock', 'out-of-stock', 'not-tracked']).optional(),
      search: z.string().max(100).optional(),
    },
    read,
    async ({ filter = 'all', search }) => {
      const q = new URLSearchParams({ filter, limit: '100' })
      if (search) q.set('search', search)
      return api('GET', `/stock?${q}`)
    }
  )

  tool(
    'set_stock',
    'Set the quantity in stock for a book. reason RESTOCK = new copies arrived, MANUAL_ADJUSTMENT = correction after a count.',
    {
      productId: z.number().int().positive(),
      newStock: z.number().int().min(0).describe('The new total quantity, not the difference'),
      reason: z.enum(['RESTOCK', 'MANUAL_ADJUSTMENT']),
      note: z.string().max(500).optional(),
    },
    write,
    ({ productId, ...body }) => api('POST', `/stock/products/${productId}/adjust`, body)
  )

  tool(
    'list_orders',
    'Orders, newest first. status: PENDING, CONFIRMED, SHIPPING, DELIVERED, CANCELLED, RETURNED. Read only.',
    {
      status: z.enum(['PENDING', 'CONFIRMED', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED']).optional(),
      search: z.string().max(100).optional().describe('Order number, name or phone'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 30'),
    },
    read,
    async ({ status, search, limit = 30 }) => {
      const q = new URLSearchParams()
      if (status) q.set('status', status)
      if (search) q.set('search', search)
      const rows = await api('GET', `/orders?${q}`)
      return { total: rows.length, orders: rows.slice(0, limit).map(order) }
    }
  )

  tool(
    'get_order',
    'One order with its items, totals, profit, tracking link and delivery status. Read only.',
    {
      orderNumber: z.string().max(40).optional().describe('e.g. AR-20261214-1234'),
      id: z.number().int().positive().optional(),
    },
    read,
    async (ref) => orderDetails(await api('GET', `/orders/${await orderIdOf(api, ref)}`))
  )

  tool(
    'get_profit',
    'Profit report. Without dates: overall overview. With from/to (YYYY-MM-DD): that period.',
    {
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    },
    read,
    ({ from, to }) => {
      if (!from && !to) return api('GET', '/profit/overview')
      const q = new URLSearchParams()
      if (from) q.set('from', from)
      if (to) q.set('to', to)
      return api('GET', `/profit/by-period?${q}`)
    }
  )

  tool(
    'get_visitors',
    'Store visitors: who is online now, or a report for a period (cities, sources, devices, top books, funnel).',
    { range: z.enum(['live', 'today', 'yesterday', '7d', '30d', 'month', 'lastmonth']).optional().describe('Default today') },
    read,
    ({ range = 'today' }) => (range === 'live' ? api('GET', '/analytics/live') : api('GET', `/analytics/summary?range=${range}`))
  )

  tool(
    'create_order',
    'Create an order exactly like the admin page "add a manual order" (same stock, profit and courier rules). ' +
      'Use it straight away when the owner pastes an order; no need to ask for confirmation. Status stays PENDING ' +
      'unless the owner said otherwise. Returns the order with totals, profit and the customer tracking link.',
    {
      fullName: z.string().min(2).max(100),
      phone: z.string().min(8).max(20),
      city: z.string().max(80).optional(),
      address: z.string().max(300).optional(),
      note: z.string().max(500).optional(),
      source: z.enum(['WHATSAPP', 'INSTAGRAM', 'FACEBOOK', 'PHONE', 'STORE', 'OTHER']).optional().describe('Default WHATSAPP'),
      status: z.enum(['PENDING', 'CONFIRMED', 'SHIPPING', 'DELIVERED']).optional().describe('Default PENDING'),
      items: z
        .array(
          z.object({
            bookId: z.number().int().positive().optional().describe('From search_books'),
            packageId: z.number().int().positive().optional().describe('From list_packages'),
            quantity: z.number().int().min(1).max(999),
            price: z.number().int().min(0).optional().describe('Unit price in MAD; omit to use the site price'),
          })
        )
        .max(50)
        .optional(),
      customItems: z
        .array(
          z.object({
            title: z.string().min(2).max(200),
            quantity: z.number().int().min(1).max(999),
            price: z.number().int().min(0).describe('Unit selling price in MAD; ask the owner if not given'),
            costPrice: z.number().int().min(0).optional().describe('Unit purchase cost in MAD, for profit'),
          })
        )
        .max(20)
        .optional()
        .describe('Books that are not on the site'),
      shippingFee: z.number().int().min(0).max(10000).optional().describe('Omit to compute like the site; 0 = no delivery'),
      paid: z
        .boolean()
        .optional()
        .describe('true when the owner says the customer already paid ("خالص", "مخلص"): the courier collects 0 while the order keeps its real prices. Default false (cash on delivery).'),
    },
    write,
    async ({ items = [], customItems = [], shippingFee, paid = false, source = 'WHATSAPP', status = 'PENDING', city = '', address = '', ...rest }) => {
      for (const i of items) {
        if (Boolean(i.bookId) === Boolean(i.packageId)) throw new Error('Each item needs exactly one of bookId or packageId')
      }
      const created = await api('POST', '/orders', {
        ...rest,
        city,
        address,
        source,
        status,
        paymentMethod: paid ? 'PREPAID' : 'CASH_ON_DELIVERY',
        ...(shippingFee !== undefined ? { shipping: shippingFee } : {}),
        items: items.filter((i) => i.bookId).map((i) => ({ productId: i.bookId, quantity: i.quantity, unitPrice: i.price ?? null })),
        packages: items.filter((i) => i.packageId).map((i) => ({ packageId: i.packageId, quantity: i.quantity, unitPrice: i.price ?? null })),
        customItems: customItems.map((c) => ({ title: c.title, quantity: c.quantity, unitPrice: c.price, unitCostPrice: c.costPrice ?? null })),
      })
      return orderDetails(created)
    }
  )

  tool(
    'update_order_status',
    'Change an order status, with the same effects as the admin panel: CONFIRMED takes the books out of stock and ' +
      'registers the parcel with the courier (Digylog); CANCELLED puts them back and withdraws a parcel not yet ' +
      'picked up. Returns the full order with the tracking link.',
    {
      orderNumber: z.string().max(40).optional().describe('e.g. AR-20261214-1234'),
      id: z.number().int().positive().optional(),
      status: z.enum(['PENDING', 'CONFIRMED', 'SHIPPING', 'DELIVERED', 'CANCELLED', 'RETURNED']),
    },
    { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    async ({ status, ...ref }) => {
      const id = await orderIdOf(api, ref)
      await api('PATCH', `/orders/${id}/status`, { status })
      return orderDetails(await api('GET', `/orders/${id}`))
    }
  )

  tool(
    'list_admin_endpoints',
    'Admin API endpoints this key may call. Without section: a short list (method, path, permission). ' +
      'With section: those endpoints with their JSON body schema. Then call admin_request.',
    { section: z.string().max(40).optional().describe('Path start, e.g. "categories", "banners", "suppliers"') },
    read,
    ({ section }) => {
      const all = endpointsFor(allows)
      if (!section) return all.map(({ body, ...e }) => e)
      return all.filter((e) => e.path.startsWith('/' + section.replace(/^\//, '')))
    }
  )

  tool(
    'admin_request',
    'Call one admin API endpoint listed by list_admin_endpoints. path is relative to /api/admin, e.g. "/categories" ' +
      'or "/suppliers/3?page=2". Ask the owner before any DELETE or order change.',
    {
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z
        .string()
        .max(300)
        .regex(/^\/[\w\-/]*(\?[\w\-=&%.,:+]*)?$/, 'Path like /categories or /orders/12'),
      body: z.record(z.any()).optional().describe('JSON body for POST/PUT/PATCH'),
    },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    ({ method, path, body }) => api(method, path, method === 'GET' || method === 'DELETE' ? undefined : body || {})
  )

  return server
}

// Calls /api/admin on this same server with the caller's key.
function loopbackApi(req) {
  const base = `http://127.0.0.1:${req.socket.localPort}/api/admin`
  const headers = {
    Authorization: req.headers.authorization,
    'Content-Type': 'application/json',
    'User-Agent': `arine-mcp (${String(req.headers['user-agent'] || '').slice(0, 120)})`,
    'X-Forwarded-For': req.ip,
  }
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined })
    const json = await res.json().catch(() => null)
    if (!res.ok || json?.success === false) {
      const e = json?.error || json || {}
      const extra = e.details || json?.conflicts
      throw new Error(`${e.code || res.status}: ${e.message || 'Request failed'}${extra ? ` ${JSON.stringify(extra)}` : ''}`)
    }
    return json?.data ?? json
  }
}

const deny = (res, status, message) =>
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null })

router.post('/', limiter, async (req, res) => {
  const key = bearerKey(req)
  const found = key ? await verifyApiKey(key) : null
  if (!found) {
    res.set('WWW-Authenticate', 'Bearer realm="arine-admin"')
    return deny(res, 401, 'Missing or invalid Arine AI key')
  }
  const allows = (permission) => keyAllows(found.admin, found.token, permission)
  const server = buildServer(loopbackApi(req), allows)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    transport.close()
    server.close()
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (err) {
    console.error('[mcp] request failed:', err.message)
    if (!res.headersSent) deny(res, 500, 'Internal error')
  }
})

// Stateless server: no event stream or session to open or close.
router.all('/', (req, res) => deny(res, 405, 'Method not allowed'))

export default router
