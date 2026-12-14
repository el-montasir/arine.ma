import { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react'
import ar from '../i18n/ar.js'

// Arabic ships with the app; French and English are fetched only when chosen.
const LOADERS = { fr: () => import('../i18n/fr.js'), en: () => import('../i18n/en.js') }
const loaded = { ar }

const LanguageContext = createContext(null)

const STORAGE_KEY = 'arine_admin_lang'
const SUPPORTED_LANGS = ['ar', 'fr', 'en']

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved && SUPPORTED_LANGS.includes(saved)) {
        return saved
      }
    } catch {
      // ignore
    }
    return 'ar' // default is Arabic
  })

  const [dicts, setDicts] = useState(loaded)
  const fetchDict = useCallback(async (lang) => {
    if (loaded[lang]) return true
    try {
      loaded[lang] = (await LOADERS[lang]()).default
      setDicts({ ...loaded })
      return true
    } catch {
      return false // offline: stay on the current language
    }
  }, [])

  // A saved French/English choice: fetch its strings once at start-up.
  useEffect(() => {
    if (loaded[language]) return
    fetchDict(language).then((ok) => {
      if (!ok) setLanguageState('ar')
    })
  }, [language, fetchDict])

  const isRTL = language === 'ar'
  const dir = isRTL ? 'rtl' : 'ltr'

  // Switch only once the new strings are here, so the screen never blanks.
  const setLanguage = useCallback(
    async (lang) => {
      if (!SUPPORTED_LANGS.includes(lang)) return
      if (!(await fetchDict(lang))) return
      setLanguageState(lang)
      try {
        localStorage.setItem(STORAGE_KEY, lang)
      } catch {
        // ignore
      }
    },
    [fetchDict]
  )

  // Sync with HTML root document
  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = dir
    if (language === 'ar') {
      document.documentElement.classList.add('font-arabic')
      document.documentElement.classList.remove('font-latin')
    } else {
      document.documentElement.classList.add('font-latin')
      document.documentElement.classList.remove('font-arabic')
    }
  }, [language, dir])

  // Translation function
  const t = useCallback(
    (key, params = {}) => {
      const dict = dicts[language] || ar
      let val = dict[key] ?? ar[key] ?? key

      if (typeof val === 'string' && params && typeof params === 'object') {
        Object.entries(params).forEach(([pKey, pVal]) => {
          val = val.replace(new RegExp(`{${pKey}}`, 'g'), String(pVal))
        })
      }
      return val
    },
    [language, dicts]
  )

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      dir,
      isRTL,
      t,
      supportedLangs: SUPPORTED_LANGS,
    }),
    [language, setLanguage, dir, isRTL, t]
  )

  // A saved French/English choice renders once its strings arrive (no flash
  // of Arabic text).
  if (!dicts[language]) return null
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  const ctx = useContext(LanguageContext)
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider')
  }
  return ctx
}

export default LanguageContext
