import { useCallback, useEffect, useState } from 'react'
import { api, formatTime, type Session } from './api'
import { SessionView } from './components/SessionView'
import { SourcePanel } from './components/SourcePanel'
import { useI18n, type Lang } from './i18n'

const sessionFromHash = () => /^#\/sessions\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1] ?? null

export default function App() {
  const { t, lang, setLang } = useI18n()
  const [sessionId, setSessionId] = useState<string | null>(sessionFromHash)
  const [history, setHistory] = useState<Session[]>([])

  const refreshHistory = useCallback(() => {
    api.sessions().then(setHistory, () => setHistory([]))
  }, [])

  useEffect(() => {
    refreshHistory()
    const onHash = () => setSessionId(sessionFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [refreshHistory])

  useEffect(() => {
    document.title = t.appTitle
  }, [t])

  const open = (id: string) => {
    window.location.hash = `#/sessions/${id}`
    refreshHistory()
  }

  return (
    <>
      <header className="top">
        <div>
          <h1>{t.appTitle}</h1>
          <p className="muted">{t.tagline}</p>
        </div>
        <div className="lang" role="group" aria-label={t.language}>
          {(['fr', 'en'] as Lang[]).map((l) => (
            <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
              {l.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      <main className="layout">
        <aside className="stack">
          <SourcePanel onStarted={open} />
          <section className="card">
            <h2>{t.history}</h2>
            <ul className="history">
              {history.map((s) => (
                <li key={s.id}>
                  <button aria-current={s.id === sessionId} onClick={() => open(s.id)}>
                    <span className="name">{s.sourceName}</span>
                    <span className="muted">
                      {s.station.toUpperCase()}
                      {s.durationMs ? ` · ${formatTime(s.durationMs)}` : ''} · {t[`status_${s.status}`]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>
        {sessionId ? (
          <SessionView key={sessionId} id={sessionId} />
        ) : (
          <section className="card empty">
            <p className="muted">{t.noSession}</p>
          </section>
        )}
      </main>
    </>
  )
}
