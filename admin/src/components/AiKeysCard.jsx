import { useEffect, useState } from 'react'
import { Bot, Plus, Copy, Check, KeyRound, AlertTriangle } from 'lucide-react'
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

// AI assistant keys (MCP): create, list, revoke. The key is shown once.
export default function AiKeysCard() {
  const { t, language } = useLanguage()
  const [keys, setKeys] = useState([])
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(null)
  const [toRevoke, setToRevoke] = useState(null)

  const load = async () => {
    try {
      const res = await api.get('/api-keys')
      setKeys(res.data || [])
      setError('')
    } catch (err) {
      setError(err.message)
    }
  }
  useEffect(() => {
    load()
  }, [])

  const create = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    try {
      const res = await api.post('/api-keys', { name: name.trim() })
      setCreated(res.data)
      setName('')
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async () => {
    if (!toRevoke) return
    setBusy(true)
    try {
      await api.del(`/api-keys/${toRevoke.id}`)
      setToRevoke(null)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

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
      <div className="flex items-center gap-3 border-b border-[var(--line)] pb-3.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--purple-bg)] text-[var(--purple)]">
          <Bot className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-[var(--ink)]">{t('aiKeysTitle')}</h3>
          <p className="text-xs text-[var(--ink-soft)]">{t('aiKeysDesc')}</p>
        </div>
      </div>

      <ul className="grid gap-1.5 text-xs text-[var(--ink-soft)] sm:grid-cols-2">
        <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--green)]" />{t('aiKeysCan1')}</li>
        <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--green)]" />{t('aiKeysCan2')}</li>
        <li className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-[var(--green)]" />{t('aiKeysCan3')}</li>
        <li className="flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5 text-[var(--orange)]" />{t('aiKeysCannot')}</li>
      </ul>

      {error ? <ErrorBanner message={error} /> : null}

      <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Input
            label={t('aiKeyName')}
            placeholder={t('aiKeyNamePlaceholder')}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={busy || !name.trim()}>
          <Plus className="h-4 w-4" />
          <span>{t('aiKeyCreate')}</span>
        </Button>
      </form>

      {keys.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-[var(--line)] py-6 text-center text-xs text-[var(--ink-soft)]">{t('aiKeysEmpty')}</p>
      ) : (
        <div className="space-y-2">
          {keys.map((k) => (
            <div
              key={k.id}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--line)] bg-[var(--bg)] p-3 text-xs ${k.revokedAt ? 'opacity-60' : ''}`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--card)] text-[var(--purple)]">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
                    <span className="truncate">{k.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        k.revokedAt ? 'bg-[var(--red-bg)] text-[var(--red)]' : 'bg-[var(--green-bg)] text-[var(--green)]'
                      }`}
                    >
                      {k.revokedAt ? t('aiKeyRevoked') : t('aiKeyActive')}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-soft)]">
                    <span className="font-mono" dir="ltr">{k.prefix}…</span>
                    <span>•</span>
                    <span>{t('aiKeyCreatedAt', { date: formatDate(k.createdAt, language) })}</span>
                    <span>•</span>
                    <span>{k.lastUsedAt ? t('aiKeyLastUsed', { date: formatDate(k.lastUsedAt, language) }) : t('aiKeyNeverUsed')}</span>
                  </div>
                </div>
              </div>
              {!k.revokedAt ? (
                <Button variant="secondary" onClick={() => setToRevoke(k)} disabled={busy}>
                  {t('aiKeyRevoke')}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {/* New key: shown once, with ready-to-paste setup */}
      <Modal open={Boolean(created)} onClose={() => setCreated(null)} title={t('aiKeyCreatedTitle')} width="max-w-2xl">
        {created ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-[10px] border border-[var(--orange)]/30 bg-[var(--orange-bg)] p-3 text-xs font-semibold text-[var(--orange)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('aiKeyShownOnce')}</span>
            </div>
            <CopyBlock label={t('aiKeyLabel')} text={created.key} />
            <CopyBlock label={t('aiKeyDesktopLabel')} text={desktopConfig} />
            <p className="text-[11px] text-[var(--ink-soft)]">{t('aiKeyDesktopHelp')}</p>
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
