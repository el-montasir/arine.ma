import { useEffect, useState } from 'react'
import { Bot, Plus, Copy, Check, KeyRound, AlertTriangle, ChevronLeft, ShieldOff } from 'lucide-react'
import { api } from '../lib/api.js'
import { formatDate } from '../lib/format.js'
import { Card } from './ui/Card.jsx'
import ErrorBanner from './ui/ErrorBanner.jsx'
import Modal from './ui/Modal.jsx'
import Button from './ui/Button.jsx'
import { Input } from './ui/Input.jsx'
import { useLanguage } from '../context/LanguageContext.jsx'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/admin'
const MCP_URL = API_BASE.replace(/\/api\/admin\/?$/, '') + '/mcp'

// Section titles, same as the admin team page.
const GROUP_LABEL = {
  dashboard: 'navDashboard',
  products: 'navProducts',
  categories: 'navCategories',
  packages: 'navPackages',
  orders: 'navOrders',
  customers: 'navCustomers',
  finance: 'navFinance',
  banners: 'navBanners',
  marketing: 'navMarketing',
  shipping: 'navShippingSettings',
  store_settings: 'navStoreSettings',
  activity_log: 'navActivityLog',
  stock: 'navStock',
  procurement: 'navProcurement',
}
// Permissions worth a second look before handing them to an assistant.
const isRisky = (p) => /_DELETE$/.test(p) || ['ORDERS_STATUS_UPDATE', 'ORDERS_UPDATE', 'FINANCE_SADAQA_MANAGE', 'PAYMENTS_MANAGE'].includes(p)

function CopyBlock({ text, label }) {
  const { t } = useLanguage()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // clipboard blocked: the text stays selectable
    }
  }
  return (
    <div>
      {label ? <p className="mb-1 text-[11px] font-semibold text-[var(--ink-soft)]">{label}</p> : null}
      <div className="relative rounded-[10px] border border-[var(--line)] bg-[var(--bg)]" dir="ltr">
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all p-3 pe-11 font-mono text-[11px] text-[var(--ink)]">{text}</pre>
        <button
          type="button"
          onClick={copy}
          aria-label={t('aiKeyCopy')}
          className="absolute end-2 top-2 rounded-[8px] border border-[var(--line)] bg-[var(--card)] p-1.5 text-[var(--ink-soft)] hover:text-[var(--ink)]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[var(--green)]" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  )
}

function PermissionPicker({ groups, value, onChange }) {
  const { t } = useLanguage()
  const all = groups.flatMap((g) => g.permissions)
  const set = (list) => onChange(all.filter((p) => list.includes(p)))
  const toggle = (p) => set(value.includes(p) ? value.filter((x) => x !== p) : [...value, p])
  const toggleGroup = (perms, on) => set(on ? [...new Set([...value, ...perms])] : value.filter((p) => !perms.includes(p)))
  const risky = value.filter(isRisky)

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="me-1 text-[11px] font-semibold text-[var(--ink-soft)]">{t('aiKeyQuick')}</span>
        {[
          ['aiKeyPresetRead', all.filter((p) => p.endsWith('_VIEW'))],
          ['aiKeyPresetAll', all],
          ['aiKeyPresetNone', []],
        ].map(([label, list]) => (
          <button
            key={label}
            type="button"
            onClick={() => set(list)}
            className="rounded-full border border-[var(--line)] bg-[var(--card)] px-3 py-1 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--bg)]"
          >
            {t(label)}
          </button>
        ))}
        <span className="ms-auto text-[11px] font-semibold tabular-nums text-[var(--ink-soft)]">
          {t('aiKeyCount', { n: value.length, total: all.length })}
        </span>
      </div>

      <div className="max-h-[22rem] space-y-2 overflow-y-auto pe-1">
        {groups.map((g) => {
          const on = g.permissions.every((p) => value.includes(p))
          return (
            <div key={g.key} className="rounded-[10px] border border-[var(--line)] bg-[var(--bg)] p-3">
              <div className="mb-2 flex items-center justify-between border-b border-[var(--line)] pb-2">
                <span className="text-xs font-bold text-[var(--ink)]">{t(GROUP_LABEL[g.key] || g.key)}</span>
                <button type="button" onClick={() => toggleGroup(g.permissions, !on)} className="text-[11px] font-semibold text-[var(--purple)] hover:underline">
                  {on ? t('deselectAllGroup') : t('selectAllGroup')}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {g.permissions.map((p) => {
                  const checked = value.includes(p)
                  return (
                    <label
                      key={p}
                      className={`flex cursor-pointer items-center gap-2 rounded-[8px] border p-2 text-xs font-medium transition-colors ${
                        checked
                          ? 'border-[var(--purple)]/20 bg-[var(--purple-bg)] text-[var(--purple)]'
                          : 'border-transparent text-[var(--ink-soft)] hover:bg-[var(--card)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggle(p)} className="h-4 w-4 accent-[var(--purple)]" />
                      <span className="select-none">{t(`perm_${p}`) || p}</span>
                      {isRisky(p) ? <AlertTriangle className="ms-auto h-3.5 w-3.5 shrink-0 text-[var(--orange)]" aria-label={t('aiKeyRiskyHint')} /> : null}
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {risky.length ? (
        <div className="flex items-start gap-2 rounded-[10px] border border-[var(--orange)]/30 bg-[var(--orange-bg)] p-2.5 text-[11px] font-semibold text-[var(--orange)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{t('aiKeyRiskyWarning')}</span>
        </div>
      ) : null}
      <p className="flex items-center gap-1.5 text-[11px] text-[var(--ink-soft)]">
        <ShieldOff className="h-3.5 w-3.5" />
        {t('aiKeyNeverGranted')}
      </p>
    </div>
  )
}

// AI assistant keys (MCP): create with chosen permissions, edit them, revoke.
export default function AiKeysCard() {
  const { t, language } = useLanguage()
  const [keys, setKeys] = useState([])
  const [groups, setGroups] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(null) // { name, scopes } while the form is open
  const [created, setCreated] = useState(null)
  const [editing, setEditing] = useState(null) // { key, scopes }
  const [toRevoke, setToRevoke] = useState(null)

  const load = async () => {
    try {
      const res = await api.get('/api-keys')
      setKeys(res.data || [])
      setGroups(res.groups || [])
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }
  useEffect(() => {
    load()
  }, [])

  const readOnly = () => groups.flatMap((g) => g.permissions).filter((p) => p.endsWith('_VIEW'))

  const run = async (fn) => {
    setBusy(true)
    try {
      await fn()
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const create = () =>
    run(async () => {
      const res = await api.post('/api-keys', { name: creating.name.trim(), scopes: creating.scopes })
      setCreating(null)
      setCreated(res.data)
      await load()
    })

  const saveEdit = () =>
    run(async () => {
      await api.put(`/api-keys/${editing.key.id}`, { scopes: editing.scopes })
      setEditing(null)
      await load()
    })

  const revoke = () =>
    run(async () => {
      await api.del(`/api-keys/${toRevoke.id}`)
      setToRevoke(null)
      setEditing(null)
      await load()
    })

  const desktopConfig = created
    ? JSON.stringify(
        {
          mcpServers: {
            arine: {
              command: 'npx',
              args: ['-y', 'mcp-remote', MCP_URL, '--header', 'Authorization:${ARINE_AUTH}'],
              env: { ARINE_AUTH: `Bearer ${created.key}` },
            },
          },
        },
        null,
        2
      )
    : ''
  const codeCommand = created ? `claude mcp add --transport http arine ${MCP_URL} --header "Authorization: Bearer ${created.key}"` : ''

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--purple-bg)] text-[var(--purple)]">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--ink)]">{t('aiKeysTitle')}</h3>
            <p className="text-xs text-[var(--ink-soft)]">{t('aiKeysDesc')}</p>
          </div>
        </div>
        <Button
          onClick={() => {
            setError('')
            setCreating({ name: '', scopes: readOnly() })
          }}
          disabled={!groups.length}
        >
          <Plus className="h-4 w-4" />
          <span>{t('aiKeyCreate')}</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] bg-[var(--bg)] px-3 py-2 text-[11px] text-[var(--ink-soft)]">
        <span className="font-semibold">{t('aiKeyServerUrl')}</span>
        <span className="font-mono text-[var(--ink)]" dir="ltr">
          {MCP_URL}
        </span>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      {keys.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-[var(--line)] py-6 text-center text-xs text-[var(--ink-soft)]">{t('aiKeysEmpty')}</p>
      ) : (
        <div className="space-y-2">
          {keys.map((k) => (
            <button
              key={k.id}
              type="button"
              disabled={Boolean(k.revokedAt)}
              onClick={() => {
                setError('')
                setEditing({ key: k, scopes: k.scopes })
              }}
              className={`flex w-full flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] p-3 text-start text-xs transition-colors ${
                k.revokedAt ? 'cursor-default opacity-60' : 'hover:border-[var(--purple)]/40 hover:bg-[var(--purple-bg)]/40'
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--card)] text-[var(--purple)]">
                  <KeyRound className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <span className="truncate">{k.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        k.revokedAt ? 'bg-[var(--red-bg)] text-[var(--red)]' : 'bg-[var(--green-bg)] text-[var(--green)]'
                      }`}
                    >
                      {k.revokedAt ? t('aiKeyRevoked') : t('aiKeyActive')}
                    </span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-soft)]">
                    <span className="font-mono" dir="ltr">{k.prefix}…</span>
                    <span>•</span>
                    <span>{t('aiKeyPermCount', { n: k.scopes.length })}</span>
                    <span>•</span>
                    <span>{k.lastUsedAt ? t('aiKeyLastUsed', { date: formatDate(k.lastUsedAt, language) }) : t('aiKeyNeverUsed')}</span>
                  </span>
                </span>
              </span>
              {!k.revokedAt ? (
                <span className="flex items-center gap-1 text-[11px] font-semibold text-[var(--purple)]">
                  {t('aiKeyEditPerms')}
                  <ChevronLeft className="h-3.5 w-3.5 ltr:rotate-180" />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {/* New key: name + permissions */}
      <Modal open={Boolean(creating)} onClose={() => setCreating(null)} title={t('aiKeyCreate')} width="max-w-2xl">
        {creating ? (
          <div className="space-y-4">
            <Input
              label={t('aiKeyName')}
              placeholder={t('aiKeyNamePlaceholder')}
              value={creating.name}
              maxLength={60}
              onChange={(e) => setCreating({ ...creating, name: e.target.value })}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <div>
              <p className="mb-2 text-xs font-bold text-[var(--ink)]">{t('aiKeyPermsTitle')}</p>
              <PermissionPicker groups={groups} value={creating.scopes} onChange={(scopes) => setCreating({ ...creating, scopes })} />
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-3">
              <Button variant="secondary" onClick={() => setCreating(null)}>
                {t('cancel')}
              </Button>
              <Button onClick={create} disabled={busy || !creating.name.trim() || !creating.scopes.length}>
                {busy ? t('saving') : t('aiKeyCreate')}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Existing key: change permissions or revoke */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? t('aiKeyEditTitle', { name: editing.key.name }) : ''} width="max-w-2xl">
        {editing ? (
          <div className="space-y-4">
            <p className="text-xs text-[var(--ink-soft)]">{t('aiKeyEditHelp')}</p>
            {error ? <ErrorBanner message={error} /> : null}
            <PermissionPicker groups={groups} value={editing.scopes} onChange={(scopes) => setEditing({ ...editing, scopes })} />
            <div className="flex flex-wrap justify-between gap-2 border-t border-[var(--line)] pt-3">
              <Button variant="danger" onClick={() => setToRevoke(editing.key)} disabled={busy}>
                {t('aiKeyRevoke')}
              </Button>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setEditing(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={saveEdit} disabled={busy || !editing.scopes.length}>
                  {busy ? t('saving') : t('aiKeySavePerms')}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Key just created: shown once, with ready-to-paste setup */}
      <Modal open={Boolean(created)} onClose={() => setCreated(null)} title={t('aiKeyCreatedTitle')} width="max-w-2xl">
        {created ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-[10px] border border-[var(--orange)]/30 bg-[var(--orange-bg)] p-3 text-xs font-semibold text-[var(--orange)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('aiKeyShownOnce')}</span>
            </div>
            <CopyBlock label={t('aiKeyLabel')} text={created.key} />
            <p className="text-[11px] text-[var(--ink-soft)]">{t('aiKeyConnectorHelp', { url: MCP_URL })}</p>
            <CopyBlock label={t('aiKeyDesktopLabel')} text={desktopConfig} />
            <CopyBlock label={t('aiKeyCodeLabel')} text={codeCommand} />
            <div className="flex justify-end border-t border-[var(--line)] pt-3">
              <Button onClick={() => setCreated(null)}>{t('aiKeyDone')}</Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={Boolean(toRevoke)} onClose={() => setToRevoke(null)} title={t('aiKeyRevoke')}>
        <p className="text-xs text-[var(--ink-soft)]">{t('aiKeyRevokeConfirm', { name: toRevoke?.name || '' })}</p>
        <div className="mt-5 flex justify-end gap-2 border-t border-[var(--line)] pt-3">
          <Button variant="secondary" onClick={() => setToRevoke(null)}>
            {t('cancel')}
          </Button>
          <Button variant="danger" onClick={revoke} disabled={busy}>
            {busy ? t('saving') : t('aiKeyRevoke')}
          </Button>
        </div>
      </Modal>
    </Card>
  )
}
