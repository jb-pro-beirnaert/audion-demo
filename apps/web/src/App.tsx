import { useCallback, useEffect, useState } from 'react'
import { api, type DemoState, type Session } from './api'
import { ChatPanel } from './components/ChatPanel'
import { ControlPanel } from './components/ControlPanel'
import { SessionView } from './components/SessionView'
import { useI18n, type Lang } from './i18n'
import { THEMES, useTheme } from './theme'

const sessionFromHash = () => /^#\/sessions\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1] ?? null

export default function App() {
  const { t, lang, setLang } = useI18n()
  const { theme, setTheme } = useTheme()
  const [sessionId, setSessionId] = useState<string | null>(sessionFromHash)
  const [history, setHistory] = useState<Session[]>([])
  const [demo, setDemo] = useState<DemoState | null>(null)
  const [chat, setChat] = useState(false)

  const refresh = useCallback(() => {
    api.sessions().then(setHistory, () => setHistory([]))
    api.demoState().then(setDemo, () => setDemo(null))
  }, [])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 5000)
    const onHash = () => setSessionId(sessionFromHash())
    window.addEventListener('hashchange', onHash)
    return () => {
      clearInterval(timer)
      window.removeEventListener('hashchange', onHash)
    }
  }, [refresh])

  useEffect(() => {
    document.title = t.appTitle
  }, [t])

  // Open the running session by default.
  useEffect(() => {
    if (!sessionId && demo?.session) window.location.hash = `#/sessions/${demo.session.id}`
  }, [sessionId, demo])

  const open = (id: string) => {
    window.location.hash = `#/sessions/${id}`
    refresh()
  }

  return (
    <>
      <header className="top">
        <div>
          <h1>{t.appTitle}</h1>
          <p className="muted">{t.tagline}</p>
        </div>
        <button className="primary chat-toggle" aria-pressed={chat} onClick={() => setChat((c) => !c)}>
          💬 {t.chatOpen}
        </button>
        <div className="top-controls">
          <div className="lang" role="group" aria-label={t.theme}>
            {THEMES.map((th) => (
              <button key={th} aria-pressed={theme === th} onClick={() => setTheme(th)}>
                {t[`theme_${th}`]}
              </button>
            ))}
          </div>
          <div className="lang" role="group" aria-label={t.language}>
            {(['fr', 'en'] as Lang[]).map((l) => (
              <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="layout">
        <aside className="stack">
          <ControlPanel demo={demo} onStarted={open} onChanged={refresh} />
          <section className="card">
            <div className="card-title">
              <h2>{t.history}</h2>
              <button
                className="link danger"
                onClick={() => {
                  if (window.confirm(t.resetAllConfirm)) void api.resetAll().then(() => { window.location.hash = ''; refresh() })
                }}
              >
                {t.resetAll}
              </button>
            </div>
            <ul className="history">
              {history.map((s) => (
                <li key={s.id}>
                  <button aria-current={s.id === sessionId} onClick={() => open(s.id)}>
                    <span className="name">{s.sourceName}</span>
                    <span className="muted">
                      {s.stations.map((x) => x.station.toUpperCase()).join(', ')} · {t[`status_${s.status}`]}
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
      {chat && <ChatPanel onClose={() => setChat(false)} sessionId={sessionId} />}
    </>
  )
}
