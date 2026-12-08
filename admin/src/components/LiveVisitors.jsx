import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Smartphone, Monitor, Tablet, MapPin, Crosshair, Globe2, X, ShoppingCart, CreditCard, Eye } from 'lucide-react'
import { Card } from './ui/Card.jsx'
import { useLanguage } from '../context/LanguageContext.jsx'
import { useTheme } from '../context/ThemeContext.jsx'

const DEVICE_ICON = { mobile: Smartphone, tablet: Tablet, desktop: Monitor }
const MOROCCO_BOUNDS = [
  [27.6, -13.3],
  [35.95, -0.95],
]
// OpenStreetMap tiles (free, no key), toned down with a CSS filter in
// index.css (.arine-tiles) so the visitor bubbles stand out, light or dark.
const TILES = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
// Visitor state → colour (same meaning in the map, legend and list).
const STATE = {
  checkout: { color: '#16a34a', ring: 'rgba(22,163,74,0.35)', icon: CreditCard },
  cart: { color: '#f59e0b', ring: 'rgba(245,158,11,0.35)', icon: ShoppingCart },
  browsing: { color: '#7c3aed', ring: 'rgba(124,58,237,0.35)', icon: Eye },
}
const stateOf = (v) => (v.kind === 'checkout' ? 'checkout' : v.kind === 'cart' || v.cart ? 'cart' : 'browsing')

function minutesAgo(iso) {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
}

// City bubbles: one per location, sized by visitors, coloured by the most
// advanced visitor there (checkout > cart > browsing).
function groupByCity(visitors) {
  const groups = new Map()
  for (const v of visitors) {
    const key = v.lat != null && v.lon != null ? `${v.lat.toFixed(2)},${v.lon.toFixed(2)}` : `none:${v.city || ''}`
    const g = groups.get(key) || { key, city: v.city, country: v.country, lat: v.lat, lon: v.lon, visitors: [] }
    g.visitors.push(v)
    groups.set(key, g)
  }
  return [...groups.values()]
    .map((g) => {
      const states = g.visitors.map(stateOf)
      const state = states.includes('checkout') ? 'checkout' : states.includes('cart') ? 'cart' : 'browsing'
      return { ...g, state }
    })
    .sort((a, b) => b.visitors.length - a.visitors.length)
}

function bubbleIcon(count, state, selected) {
  const s = STATE[state]
  const size = Math.min(56, 26 + count * 5)
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div class="arine-bubble${selected ? ' is-selected' : ''}" style="--c:${s.color};--r:${s.ring};width:${size}px;height:${size}px">
      <span class="arine-bubble-pulse"></span><span class="arine-bubble-core">${count}</span></div>`,
  })
}

export default function LiveVisitors({ live, error }) {
  const { t } = useLanguage()
  const { theme } = useTheme()
  const el = useRef(null)
  const map = useRef(null)
  const tiles = useRef(null)
  const layer = useRef(null)
  const fitted = useRef(false)
  const [selected, setSelected] = useState(null) // city group key

  const visitors = useMemo(() => live?.visitors || [], [live])
  const groups = useMemo(() => groupByCity(visitors), [visitors])
  const located = useMemo(() => groups.filter((g) => g.lat != null), [groups])
  const shown = selected ? groups.filter((g) => g.key === selected) : groups

  useEffect(() => {
    if (map.current || !el.current) return
    map.current = L.map(el.current, { zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 2, scrollWheelZoom: false })
    map.current.fitBounds(MOROCCO_BOUNDS)
    L.control.zoom({ position: 'topright' }).addTo(map.current)
    layer.current = L.layerGroup().addTo(map.current)
    return () => {
      map.current?.remove()
      map.current = null
    }
  }, [])

  // Light or dark basemap with the admin theme.
  useEffect(() => {
    if (!map.current) return
    tiles.current?.remove()
    tiles.current = L.tileLayer(TILES, {
      maxZoom: 13,
      className: theme === 'dark' ? 'arine-tiles arine-tiles-dark' : 'arine-tiles',
      attribution: '© OpenStreetMap',
    }).addTo(map.current)
  }, [theme])

  useEffect(() => {
    if (!layer.current) return
    layer.current.clearLayers()
    for (const g of located) {
      const marker = L.marker([g.lat, g.lon], { icon: bubbleIcon(g.visitors.length, g.state, g.key === selected), riseOnHover: true })
      marker.bindTooltip(`<b>${g.city || t('visUnknownCity')}</b> · ${t('visOnline', { n: g.visitors.length })}`, { direction: 'top', offset: [0, -14] })
      marker.on('click', () => setSelected((k) => (k === g.key ? null : g.key)))
      marker.addTo(layer.current)
    }
    // First time we have visitors: frame them (Morocco stays the default).
    if (!fitted.current && located.length && map.current) {
      fitted.current = true
      const outside = located.some((g) => g.lat < 27 || g.lat > 36.5 || g.lon < -14 || g.lon > 0)
      if (outside) map.current.fitBounds(L.latLngBounds(located.map((g) => [g.lat, g.lon])).pad(0.3), { maxZoom: 7 })
    }
  }, [located, selected, t])

  const focus = (g) => {
    setSelected((k) => (k === g.key ? null : g.key))
    if (g.lat != null && map.current) map.current.flyTo([g.lat, g.lon], Math.max(map.current.getZoom(), 8), { duration: 0.6 })
  }
  const showMorocco = () => {
    setSelected(null)
    map.current?.flyToBounds(MOROCCO_BOUNDS, { duration: 0.6 })
  }
  const showAll = () => {
    setSelected(null)
    if (located.length) map.current?.flyToBounds(L.latLngBounds(located.map((g) => [g.lat, g.lon])).pad(0.3), { duration: 0.6, maxZoom: 8 })
  }

  const counts = { browsing: 0, cart: 0, checkout: 0 }
  for (const v of visitors) counts[stateOf(v)] += 1

  return (
    <Card padded={false} className="overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <span className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--green)] opacity-60" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-[var(--green)]" />
          </span>
          <div>
            <p className="text-[11px] font-semibold text-[var(--ink-soft)]">{t('visLiveTitle')}</p>
            <p className="text-2xl font-extrabold leading-none tabular-nums text-[var(--ink)]">
              {live?.online ?? 0} <span className="text-sm font-semibold text-[var(--ink-soft)]">{t('visOnlineWord')}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
          {['browsing', 'cart', 'checkout'].map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] px-2.5 py-1 text-[var(--ink)]">
              <span className="h-2 w-2 rounded-full" style={{ background: STATE[k].color }} />
              {t(`visState_${k}`)} <b className="tabular-nums">{counts[k]}</b>
            </span>
          ))}
        </div>
      </div>
      {error ? <p className="px-5 py-2 text-xs text-[var(--red)]">{error}</p> : null}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px]">
        {/* Map */}
        <div className="relative isolate">
          <div ref={el} className="h-[360px] w-full sm:h-[460px]" />
          <div className="absolute left-3 top-3 z-[500] flex gap-1.5" dir="ltr">
            <button type="button" onClick={showMorocco} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--card)]/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)] shadow-sm backdrop-blur hover:bg-[var(--bg)]">
              <Crosshair className="h-3.5 w-3.5" /> {t('visMapMorocco')}
            </button>
            <button type="button" onClick={showAll} disabled={!located.length} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--card)]/95 px-3 py-1.5 text-[11px] font-semibold text-[var(--ink)] shadow-sm backdrop-blur hover:bg-[var(--bg)] disabled:opacity-50">
              <Globe2 className="h-3.5 w-3.5" /> {t('visMapAll')}
            </button>
          </div>
          {visitors.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
              <p className="rounded-full border border-[var(--line)] bg-[var(--card)]/95 px-4 py-2 text-xs font-semibold text-[var(--ink-soft)] shadow-sm backdrop-blur">{t('visNobody')}</p>
            </div>
          ) : null}
        </div>

        {/* Cities and visitors */}
        <div className="max-h-[460px] overflow-y-auto border-t border-[var(--line)] lg:border-s lg:border-t-0">
          {selected ? (
            <button type="button" onClick={() => setSelected(null)} className="sticky top-0 z-10 flex w-full items-center justify-between border-b border-[var(--line)] bg-[var(--purple-bg)] px-4 py-2 text-xs font-semibold text-[var(--purple)]">
              {t('visShowingCity', { city: shown[0]?.city || t('visUnknownCity') })}
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {groups.length === 0 ? (
            <p className="px-4 py-10 text-center text-xs text-[var(--ink-soft)]">{t('visNobody')}</p>
          ) : (
            shown.map((g) => (
              <div key={g.key} className="border-b border-[var(--line)] last:border-0">
                <button type="button" onClick={() => focus(g)} className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-start hover:bg-[var(--bg)]">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATE[g.state].color }} />
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--ink-soft)]" />
                    <span className="truncate text-sm font-bold text-[var(--ink)]">{g.city || t('visUnknownCity')}</span>
                    {g.country && g.country !== 'MA' ? <span className="text-[11px] text-[var(--ink-soft)]">{g.country}</span> : null}
                  </span>
                  <span className="shrink-0 rounded-full bg-[var(--bg)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--ink)]">{g.visitors.length}</span>
                </button>
                <ul className="space-y-1 px-4 pb-3">
                  {g.visitors.map((v) => {
                    const DeviceIcon = DEVICE_ICON[v.device] || Monitor
                    const st = stateOf(v)
                    const StateIcon = STATE[st].icon
                    return (
                      <li key={v.id} className="flex items-center gap-2 rounded-[10px] bg-[var(--bg)] px-2.5 py-2 text-xs">
                        <StateIcon className="h-3.5 w-3.5 shrink-0" style={{ color: STATE[st].color }} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold text-[var(--ink)]">{v.title || t(`visKind_${v.kind}`)}</span>
                          <span className="flex items-center gap-1.5 text-[10.5px] text-[var(--ink-soft)]">
                            <DeviceIcon className="h-3 w-3" aria-hidden="true" />
                            {t(`visSource_${v.source}`)} · {t('visMinutesAgo', { n: minutesAgo(v.since) })}
                          </span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </div>
    </Card>
  )
}
