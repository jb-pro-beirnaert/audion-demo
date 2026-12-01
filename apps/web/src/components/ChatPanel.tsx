import { Fragment, useRef, useState, type FormEvent } from 'react'
import { useI18n } from '../i18n'

type Riposte = { counterAdId: string; adId: string; sessionId: string; competitor: string }
type ToolCall = { id: string; name: string; label: string; args: Record<string, unknown>; done: boolean; error: boolean; riposte?: Riposte }

/** V10: asks the session view to open a counter-ad panel (the chat lives outside it). */
export const OPEN_COUNTER_AD = 'audion:open-counter-ad'
type Turn = { role: 'user' | 'assistant'; content: string; tools: ToolCall[]; error?: string; pending?: boolean }

/** Minimal rendering of the agent's markdown: **bold** and line breaks (no HTML injection). */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  )
}

const argsSummary = (args: Record<string, unknown>) =>
  Object.entries(args)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ')

/**
 * "Ask the ad intelligence" (specs/v5): POST /chat streams server-sent events
 * (chat.tool_call, chat.tool_result, chat.token, chat.done, chat.error).
 */
export function ChatPanel({ onClose, sessionId }: { onClose: () => void; sessionId?: string | null }) {
  const { t } = useI18n()
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  const update = (fn: (last: Turn) => Turn) =>
    setTurns((ts) => [...ts.slice(0, -1), fn(ts.at(-1)!)])

  const ask = async (question: string) => {
    if (!question.trim() || busy) return
    const history = [...turns, { role: 'user' as const, content: question, tools: [] }]
    setTurns([...history, { role: 'assistant', content: '', tools: [], pending: true }])
    setInput('')
    setBusy(true)
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.map((m) => ({ role: m.role, content: m.content })), sessionId: sessionId ?? undefined }),
      })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        let i: number
        while ((i = buffer.indexOf('\n\n')) >= 0) {
          const raw = buffer.slice(0, i)
          buffer = buffer.slice(i + 2)
          const event = /^event: (.+)$/m.exec(raw)?.[1]
          const data = /^data: (.+)$/m.exec(raw)?.[1]
          if (!event || !data) continue
          const d = JSON.parse(data) as Record<string, unknown>
          if (event === 'chat.token') update((l) => ({ ...l, content: l.content + String(d.text) }))
          if (event === 'chat.tool_call')
            update((l) => ({
              ...l,
              tools: [...l.tools, { id: String(d.id), name: String(d.name), label: String(d.label), args: (d.args ?? {}) as Record<string, unknown>, done: false, error: false }],
            }))
          if (event === 'chat.tool_result')
            update((l) => ({
              ...l,
              tools: l.tools.map((x) => (x.id === d.id ? { ...x, done: true, error: Boolean(d.isError), riposte: d.riposte as Riposte | undefined } : x)),
            }))
          if (event === 'chat.error') update((l) => ({ ...l, error: String(d.message) }))
        }
        box.current?.scrollTo({ top: box.current.scrollHeight })
      }
    } catch (e) {
      update((l) => ({ ...l, error: (e as Error).message }))
    } finally {
      update((l) => ({ ...l, pending: false }))
      setBusy(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void ask(input)
  }

  return (
    <aside className="chat card" aria-label={t.chatTitle}>
      <div className="card-title">
        <h3>💬 {t.chatTitle}</h3>
        <button onClick={onClose} aria-label={t.close}>
          ✕
        </button>
      </div>
      <div className="chat-log" ref={box}>
        {turns.length === 0 && (
          <div className="stack">
            <p className="muted">{t.chatHint}</p>
            {t.chatExamples.map((q) => (
              <button key={q} className="example" onClick={() => void ask(q)}>
                {q}
              </button>
            ))}
          </div>
        )}
        {turns.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.tools.length > 0 && (
              <ul className="tools">
                {m.tools.map((x) => (
                  <li key={x.id} className={x.error ? 'error' : x.done ? 'done' : 'running'} title={argsSummary(x.args)}>
                    {x.name === 'start_riposte' ? '⚡' : '🔧'} {x.label} <span className="muted mono">{argsSummary(x.args)}</span>
                    {x.riposte && (
                      <button
                        className="link"
                        onClick={() => {
                          if (x.riposte!.sessionId !== sessionId) window.location.hash = `#/sessions/${x.riposte!.sessionId}`
                          setTimeout(() => window.dispatchEvent(new CustomEvent(OPEN_COUNTER_AD, { detail: { adId: x.riposte!.adId } })), 600)
                        }}
                      >
                        {t.seeRiposte}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {m.content ? (
              <p>
                <Rich text={m.content} />
              </p>
            ) : (
              m.pending && <p className="muted">{t.thinking}</p>
            )}
            {m.error && <p className="error">{m.error}</p>}
          </div>
        ))}
      </div>
      <form className="chat-input" onSubmit={submit}>
        <input value={input} placeholder={t.chatPlaceholder} onChange={(e) => setInput(e.target.value)} disabled={busy} />
        <button className="primary" disabled={busy || !input.trim()}>
          {t.send}
        </button>
      </form>
    </aside>
  )
}
