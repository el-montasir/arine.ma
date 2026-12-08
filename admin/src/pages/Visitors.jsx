import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Radio, Users, MousePointerClick, ShoppingCart, CreditCard, PackageCheck, Smartphone, Monitor, Tablet, MapPin } from 'lucide-react'
import useFetch from '../lib/useFetch.js'
import { formatNumber } from '../lib/format.js'
import { PageHeader, Card, StatCard } from '../components/ui/Card.jsx'
import ErrorBanner from '../components/ui/ErrorBanner.jsx'
import Spinner from '../components/ui/Spinner.jsx'
import { useLanguage } from '../context/LanguageContext.jsx'

const RANGES = ['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'custom']
const DEVICE_ICON = { mobile: Smartphone, tablet: Tablet, desktop: Monitor }
const MOROCCO = [31.8, -7.1]

// Re-fetches a path every `ms` without flashing the loading state.
function usePolling(path, ms) {
  const result = useFetch(path)
  const { reload } = result
  useEffect(() => {
    if (!path) return undefined
    const id = setInterval(reload, ms)
    return () => clearInterval(id)
  }, [path, ms, reload])
  return result
}

function LiveMap({ visitors }) {
  const el = useRef(null)
  const map = useRef(null)
  const layer = useRef(null)

  useEffect(() => {
    if (map.current || !el.current) return
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView(MOROCCO, 5)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 12,
      attribution: '© OpenStreetMap',
    }).addTo(map.current)
    layer.current = L.layerGroup().addTo(map.current)
    return () => {
      map.current?.remove()
      map.current = null
    }
  }, [])

  // One circle per city, sized by how many people are there right now.
  useEffect(() => {
    if (!layer.current) return
    layer.current.clearLayers()
    const groups = new Map()
    for (const v of visitors) {
      if (v.lat == null || v.lon == null) continue
      const key = `${v.lat},${v.lon}`
      const g = groups.get(key) || { lat: v.lat, lon: v.lon, city: v.city, n: 0, checkout: 0 }
      g.n += 1
      if (v.kind === 'checkout') g.checkout += 1
      groups.set(key, g)
    }
    for (const g of groups.values()) {
      L.circleMarker([g.lat, g.lon], {
        radius: 7 + Math.min(g.n, 10) * 2,
        color: g.checkout ? '#16a34a' : '#7c3aed',
        weight: 2,
        fillColor: g.checkout ? '#22c55e' : '#8b5cf6',
        fillOpacity: 0.45,
      })
        .bindTooltip(`${g.city || '—'} · ${g.n}`, { direction: 'top' })
        .addTo(layer.current)
    }
  }, [visitors])

  return <div ref={el} className="h-[340px] w-full overflow-hidden rounded-[12px] border border-[var(--line)] sm:h-[420px]" style={{ zIndex: 0 }} />
}

function Bars({ rows, labelOf, valueOf, color = 'var(--purple)' }) {
  const max = Math.max(1, ...rows.map(valueOf))
  if (!rows.length) return <p className="py-4 text-center text-xs text-[var(--ink-soft)]">—</p>
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="text-xs">
          <div className="mb-0.5 flex justify-between gap-2">
            <span className="truncate font-semibold text-[var(--ink)]">{labelOf(r)}</span>
            <span className="shrink-0 tabular-nums text-[var(--ink-soft)]">{formatNumber(valueOf(r))}</span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--bg)]">
            <div className="h-1.5 rounded-full" style={{ width: `${(valueOf(r) / max) * 100}%`, background: color }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function SeriesChart({ series, hourly, language }) {
  const max = Math.max(1, ...series.map((s) => s.visitors))
  const label = (t) => {
    const [d, h] = t.split('T')
    if (hourly) return `${h}h`
    const [, m, day] = d.split('-')
    return language === 'en' ? `${m}/${day}` : `${day}/${m}`
  }
  if (!series.length) return <p className="py-10 text-center text-xs text-[var(--ink-soft)]">—</p>
  return (
    <div dir="ltr" className="flex h-44 items-end gap-1 overflow-x-auto pb-5 pt-2">
      {series.map((s) => (
        <div key={s.t} className="group relative flex min-w-[14px] flex-1 flex-col items-center justify-end" style={{ height: '100%' }}>
          <span className="absolute -top-1 hidden rounded bg-[var(--ink)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--card)] group-hover:block">{s.visitors}</span>
          <div className="w-full rounded-t-[4px] bg-[var(--purple)]/80 transition-colors group-hover:bg-[var(--purple)]" style={{ height: `${(s.visitors / max) * 100}%`, minHeight: 2 }} />
          <span className="absolute -bottom-5 text-[9px] text-[var(--ink-soft)]">{label(s.t)}</span>
        </div>
      ))}
    </div>
  )
}

export default function Visitors() {
  const { t, language } = useLanguage()
  const [range, setRange] = useState('today')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const live = usePolling('/analytics/live', 10_000)
  const summaryPath =
    range === 'custom' ? (from && to ? `/analytics/summary?range=custom&from=${from}&to=${to}` : null) : `/analytics/summary?range=${range}`
  const summary = usePolling(summaryPath, 60_000)

  const lv = live.data
  const s = summary.data
  const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—')

  const kindLabel = (v) => {
    if (v.title) return v.title
    return t(`visKind_${v.kind}`)
  }
  const sourceLabel = (k) => t(`visSource_${k}`)
  const funnel = useMemo(
    () =>
      s
        ? [
            { key: 'sessions', icon: Users, value: s.totals.sessions },
            { key: 'carts', icon: ShoppingCart, value: s.totals.carts },
            { key: 'checkouts', icon: CreditCard, value: s.totals.checkouts },
            { key: 'orders', icon: PackageCheck, value: s.totals.orders },
          ]
        : [],
    [s]
  )

  return (
    <div className="space-y-4">
      <PageHeader title={t('visTitle')} subtitle={t('visSubtitle')} />

      {/* Live */}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--green)] opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[var(--green)]" />
            </span>
            {t('visLiveTitle')}
          </h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-[var(--green-bg)] px-3 py-1 font-bold text-[var(--green)]">
              {t('visOnline', { n: lv?.online ?? 0 })}
            </span>
            <span className="rounded-full bg-[var(--orange-bg)] px-3 py-1 font-semibold text-[var(--orange)]">{t('visInCart', { n: lv?.inCart ?? 0 })}</span>
            <span className="rounded-full bg-[var(--purple-bg)] px-3 py-1 font-semibold text-[var(--purple)]">{t('visInCheckout', { n: lv?.inCheckout ?? 0 })}</span>
          </div>
        </div>
        {live.error ? <ErrorBanner message={live.error} /> : null}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <LiveMap visitors={lv?.visitors || []} />
          </div>
          <div className="max-h-[420px] space-y-1.5 overflow-y-auto">
            {(lv?.visitors || []).length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--ink-soft)]">{t('visNobody')}</p>
            ) : (
              lv.visitors.map((v) => {
                const DeviceIcon = DEVICE_ICON[v.device] || Monitor
                return (
                  <div key={v.id} className="flex items-start gap-2.5 rounded-[10px] border border-[var(--line)] px-3 py-2 text-xs">
                    <DeviceIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ink-soft)]" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1 font-bold text-[var(--ink)]">
                        <MapPin className="h-3 w-3 text-[var(--purple)]" aria-hidden="true" />
                        {v.city || t('visUnknownCity')}
                        {v.country && v.country !== 'MA' ? <span className="font-normal text-[var(--ink-soft)]">({v.country})</span> : null}
                      </p>
                      <p className="truncate text-[var(--ink-soft)]">{kindLabel(v)}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-[var(--bg)] px-2 py-0.5 text-[10px] text-[var(--ink-soft)]">{sourceLabel(v.source)}</span>
                  </div>
                )
              })
            )}
          </div>
        </div>
      </Card>

      {/* Range */}
      <div className="flex flex-wrap items-center gap-1.5">
        {RANGES.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRange(r)}
            className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              range === r ? 'bg-[var(--purple)] text-white shadow-sm' : 'border border-[var(--line)] bg-[var(--card)] text-[var(--ink-soft)] hover:text-[var(--ink)]'
            }`}
          >
            {t(`visRange_${r}`)}
          </button>
        ))}
        {range === 'custom' ? (
          <span className="flex items-center gap-1.5 text-xs">
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="rounded-[8px] border border-[var(--line)] bg-[var(--card)] px-2 py-1 text-[var(--ink)]" />
            →
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="rounded-[8px] border border-[var(--line)] bg-[var(--card)] px-2 py-1 text-[var(--ink)]" />
          </span>
        ) : null}
      </div>

      {summary.error ? <ErrorBanner message={summary.error} /> : null}
      {!s ? (
        summaryPath ? <div className="flex justify-center py-10"><Spinner label={t('loadingData')} /></div> : null
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label={t('visStatVisitors')} value={formatNumber(s.totals.visitors)} icon={Users} tone="brand" />
            <StatCard label={t('visStatSessions')} value={formatNumber(s.totals.sessions)} icon={Radio} />
            <StatCard label={t('visStatPageviews')} value={formatNumber(s.totals.pageviews)} icon={MousePointerClick} />
            <StatCard label={t('visStatConversion')} value={`${s.totals.conversion}%`} icon={PackageCheck} tone="ok" sub={t('visConversionSub', { orders: s.totals.orders })} />
          </div>

          <Card>
            <h3 className="mb-1 text-sm font-bold text-[var(--ink)]">{t(s.range.hourly ? 'visChartHourly' : 'visChartDaily')}</h3>
            <SeriesChart series={s.series} hourly={s.range.hourly} language={language} />
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">{t('visFunnel')}</h3>
              <div className="space-y-2.5">
                {funnel.map((f, i) => {
                  const Icon = f.icon
                  const base = funnel[0].value
                  return (
                    <div key={f.key}>
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                          <Icon className="h-3.5 w-3.5 text-[var(--purple)]" aria-hidden="true" /> {t(`visFunnel_${f.key}`)}
                        </span>
                        <span className="tabular-nums text-[var(--ink-soft)]">
                          <b className="text-[var(--ink)]">{formatNumber(f.value)}</b> {i > 0 ? `· ${pct(f.value, base)}` : ''}
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-[var(--bg)]">
                        <div className="h-2.5 rounded-full bg-gradient-to-r from-[var(--purple)] to-[#a78bfa]" style={{ width: base ? `${Math.max(2, (f.value / base) * 100)}%` : '0%' }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </Card>
            <Card>
              <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">{t('visTopCities')}</h3>
              <Bars rows={s.cities} labelOf={(r) => (r.city ? (r.country && r.country !== 'MA' ? `${r.city} (${r.country})` : r.city) : t('visUnknownCity'))} valueOf={(r) => r.visitors} />
            </Card>
            <Card>
              <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">{t('visSources')}</h3>
              <Bars rows={s.sources} labelOf={(r) => sourceLabel(r.key)} valueOf={(r) => r.sessions} color="var(--blue)" />
            </Card>
            <Card>
              <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">{t('visDevices')}</h3>
              <Bars rows={s.devices} labelOf={(r) => t(`visDevice_${r.key}`)} valueOf={(r) => r.sessions} color="var(--green)" />
            </Card>
            <Card className="lg:col-span-2">
              <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">{t('visTopItems')}</h3>
              <Bars rows={s.topItems} labelOf={(r) => (r.type === 'PACKAGE' ? `📦 ${r.title}` : r.title)} valueOf={(r) => r.views} color="var(--orange)" />
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
