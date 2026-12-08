import { useEffect, useMemo, useState } from 'react'
import { Radio, Users, MousePointerClick, ShoppingCart, CreditCard, PackageCheck } from 'lucide-react'
import useFetch from '../lib/useFetch.js'
import { formatNumber } from '../lib/format.js'
import { PageHeader, Card, StatCard } from '../components/ui/Card.jsx'
import ErrorBanner from '../components/ui/ErrorBanner.jsx'
import Spinner from '../components/ui/Spinner.jsx'
import { useLanguage } from '../context/LanguageContext.jsx'
import LiveVisitors from '../components/LiveVisitors.jsx'

const RANGES = ['today', 'yesterday', '7d', '30d', 'month', 'lastmonth', 'custom']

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

// Rounds the chart ceiling up to a friendly number (1, 2, 5, 10, 20, 50…).
function niceMax(n) {
  if (n <= 4) return 4
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= n)
}

function SeriesChart({ series, hourly, language, t }) {
  const top = niceMax(Math.max(0, ...series.map((s) => s.visitors)))
  const total = series.reduce((a, s) => a + s.visitors, 0)
  // Show at most ~8 axis labels so they never overlap.
  const every = Math.max(1, Math.ceil(series.length / 8))
  const label = (key) => {
    const [d, h] = key.split('T')
    if (hourly) return `${h}h`
    const [, m, day] = d.split('-')
    return language === 'en' ? `${m}/${day}` : `${day}/${m}`
  }
  if (!series.length || !total) return <p className="py-14 text-center text-xs text-[var(--ink-soft)]">{t('visNoData')}</p>
  return (
    <div dir="ltr" className="flex gap-2 pt-2">
      {/* Y axis */}
      <div className="flex h-44 w-6 shrink-0 flex-col justify-between text-end text-[10px] tabular-nums text-[var(--ink-soft)]">
        <span>{top}</span>
        <span>{top / 2}</span>
        <span>0</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-44">
          {[0, 50, 100].map((p) => (
            <div key={p} className="absolute inset-x-0 border-t border-dashed border-[var(--line)]" style={{ top: `${p}%` }} />
          ))}
          <div className="absolute inset-0 flex items-end gap-[3px]">
            {series.map((s) => (
              <div key={s.t} className="group relative flex h-full flex-1 items-end justify-center">
                {s.visitors > 0 ? (
                  <span className="pointer-events-none absolute z-10 hidden whitespace-nowrap rounded-md bg-[var(--ink)] px-2 py-1 text-[10px] font-semibold text-[var(--card)] shadow group-hover:block" style={{ bottom: `calc(${(s.visitors / top) * 100}% + 6px)` }}>
                    {label(s.t)} · {s.visitors}
                  </span>
                ) : null}
                <div
                  className={`w-full max-w-[22px] rounded-t-[5px] transition-colors ${s.visitors ? 'bg-[var(--purple)]/75 group-hover:bg-[var(--purple)]' : 'bg-[var(--line)]'}`}
                  style={{ height: s.visitors ? `${(s.visitors / top) * 100}%` : 2 }}
                />
              </div>
            ))}
          </div>
        </div>
        {/* X axis */}
        <div className="mt-1.5 flex gap-[3px]">
          {series.map((s, i) => (
            <span key={s.t} className="flex-1 text-center text-[10px] text-[var(--ink-soft)]">
              {i % every === 0 ? label(s.t) : ''}
            </span>
          ))}
        </div>
      </div>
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

      <LiveVisitors live={lv} error={live.error} />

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
            <SeriesChart series={s.series} hourly={s.range.hourly} language={language} t={t} />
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
