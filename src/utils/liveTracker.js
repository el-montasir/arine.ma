// Anonymous visitor heartbeat for the admin "Visitors" page (live map and
// visit counts). Sends a random visitor id and session id, the page being
// viewed and a few events — never names, phones or addresses.

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000/api'
const PING_URL = `${API_URL}/live/ping`
const VISITOR_KEY = 'arine_vid'
const SESSION_KEY = 'arine_sid'
const SESSION_IDLE_MS = 30 * 60 * 1000
const BEAT_MS = 30 * 1000

function randomId() {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function storage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function visitorId() {
  const s = storage()
  let id = s?.getItem(VISITOR_KEY)
  if (!id) {
    id = randomId()
    s?.setItem(VISITOR_KEY, id)
  }
  return id
}

// A session ends after 30 minutes without activity (like Shopify).
let memorySession = null
function sessionId() {
  const s = storage()
  const now = Date.now()
  let session = memorySession
  try {
    session = JSON.parse(s?.getItem(SESSION_KEY) || 'null') || memorySession
  } catch {
    /* keep memory copy */
  }
  if (!session || now - session.t > SESSION_IDLE_MS) session = { id: randomId(), t: now, fresh: true }
  else session = { ...session, t: now, fresh: false }
  memorySession = session
  try {
    s?.setItem(SESSION_KEY, JSON.stringify({ id: session.id, t: session.t }))
  } catch {
    /* storage full or blocked */
  }
  return session
}

export function pageKindOf(pathname) {
  if (pathname === '/') return { k: 'home' }
  const book = pathname.match(/^\/book\/(\d+)/)
  if (book) return { k: 'book', id: Number(book[1]) }
  const pkg = pathname.match(/^\/package\/(\d+)/)
  if (pkg) return { k: 'package', id: Number(pkg[1]) }
  const map = { '/shop': 'shop', '/packages': 'packages', '/cart': 'cart', '/checkout': 'checkout', '/order-success': 'success', '/track-order': 'track' }
  return { k: map[pathname] || 'other' }
}

let current = { p: '/', k: 'other' }
let timer = null

function send(e, extra = {}) {
  if (typeof window === 'undefined' || navigator.webdriver) return
  const session = sessionId()
  const body = { v: visitorId(), s: session.id, e, p: current.p, k: current.k, id: current.id, ...extra }
  if (session.fresh) {
    // First hit of a session: where the visitor came from.
    body.ref = document.referrer || ''
    body.src = new URLSearchParams(window.location.search).get('utm_source') || ''
  }
  const json = JSON.stringify(body)
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(PING_URL, new Blob([json], { type: 'text/plain' }))) return
  } catch {
    /* fall back to fetch */
  }
  fetch(PING_URL, { method: 'POST', body: json, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {})
}

function startBeat() {
  if (timer) return
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') send('beat')
  }, BEAT_MS)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') send('beat')
  })
}

export function trackLiveView(pathname) {
  current = { p: pathname, ...pageKindOf(pathname) }
  send('view')
  startBeat()
}

export const trackLiveCart = () => send('cart')
export const trackLiveCheckout = () => send('checkout')
export const trackLiveOrder = (orderNumber) => send('order', { o: orderNumber })
