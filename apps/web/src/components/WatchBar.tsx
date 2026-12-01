import { useEffect, useState } from 'react'
import { api, type Ad, type Persona, type Session, type WatchDecision } from '../api'
import { useI18n } from '../i18n'

// V9: who we are (persona), what we watch, the autopilot switch, and the watch agent's live
// decisions on the competitors' ads.

export function PersonaBar(props: { session: Session; onChange: (s: Partial<Session>) => void }) {
  const { t, sector: sectorName } = useI18n()
  const { session, onChange } = props
  const [personas, setPersonas] = useState<Persona[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.personas().then(setPersonas, () => undefined)
  }, [])
  const persona = personas.find((p) => p.id === session.personaBrandId) ?? session.persona ?? null
  const watch = persona?.watch ?? persona?.profile?.watch ?? null
  if (!persona) return null

  const update = async (body: { autopilot?: boolean; personaBrandId?: string }) => {
    setBusy(true)
    try {
      const r = await api.updateWatch(session.id, body)
      onChange({ autopilot: r.autopilot, personaBrandId: r.personaBrandId, persona: r.persona })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="persona-bar">
      <div className="persona-who">
        <span className="muted small">{t.youAre}</span>
        {personas.length > 1 ? (
          <select value={persona.id} disabled={busy} onChange={(e) => void update({ personaBrandId: e.target.value })}>
            {personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <strong>{persona.name}</strong>
        )}
        {watch && (
          <span className="muted small">
            {t.watching} {[...watch.brands, ...watch.sectors.map((s) => sectorName(s))].join(' · ')}
          </span>
        )}
      </div>
      <button
        className={`autopilot ${session.autopilot ? 'on' : ''}`}
        role="switch"
        aria-checked={Boolean(session.autopilot)}
        disabled={busy}
        onClick={() => void update({ autopilot: !session.autopilot })}
        title={t.autopilotHint}
      >
        <span className="knob" aria-hidden />
        {t.autopilot} {session.autopilot ? t.on : t.off}
      </button>
    </div>
  )
}

const ICON: Record<string, string> = { queued: '⋯', thinking: '🔎', riposte: '⚡', skip: '⤼', wait: '⏳', failed: '✕' }

/** The watch agent's decisions and ready ripostes, shown in the Notifications tab. */
export function WatchFeed(props: {
  decisions: WatchDecision[]
  ready: { counterAdId: string; adId: string }[]
  ads: Ad[]
  onOpen: (ad: Ad) => void
}) {
  const { t } = useI18n()
  const { decisions, ready, ads, onOpen } = props
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const items = decisions.filter((d) => !hidden.has(d.id))
  const readyItems = ready.filter((r) => !hidden.has(r.counterAdId))
  if (!items.length && !readyItems.length) return null
  const hide = (id: string) => setHidden((h) => new Set(h).add(id))
  const adOf = (id: string) => ads.find((a) => a.id === id)

  return (
    <div className="watch-feed" role="status" aria-live="polite">
      {readyItems.map((r) => {
        const ad = adOf(r.adId)
        return (
          <div key={r.counterAdId} className="watch-alert ready">
            <span className="wa-icon" aria-hidden>✓</span>
            <div className="wa-body">
              <strong>
                {t.riposteReady} {ad?.brand ? `· ${ad.brand.name}` : ''}
              </strong>
              <span className="muted small">{t.riposteReadyHint}</span>
            </div>
            {ad && <button className="primary" onClick={() => onOpen(ad)}>{t.listenValidate}</button>}
            <button className="wa-close" aria-label={t.close} onClick={() => hide(r.counterAdId)}>✕</button>
          </div>
        )
      })}
      {items.map((d) => {
        const kind = d.status === 'queued' || d.status === 'thinking' || d.status === 'failed' ? d.status : (d.decision ?? 'skip')
        const ad = adOf(d.adId)
        const title =
          kind === 'queued'
            ? `${t.watchQueued} ${d.competitor}`
            : kind === 'thinking'
            ? `${t.watchThinking} ${d.competitor}`
            : kind === 'riposte'
              ? `${t.watchRiposte} ${d.competitor}`
              : kind === 'wait'
                ? `${t.watchWait} ${d.competitor}`
                : kind === 'failed'
                  ? `${t.watchFailed} ${d.competitor}`
                  : `${t.watchSkip} ${d.competitor}`
        return (
          <div key={d.id} className={`watch-alert ${kind}`}>
            <span className="wa-icon" aria-hidden>{ICON[kind]}</span>
            <div className="wa-body">
              <strong>
                {title} <span className="muted small">· {d.ad?.station.toUpperCase()}</span>
              </strong>
              {d.justification && (
                <span className="small" lang="fr">
                  {d.source === 'rule' && <em className="rule-tag">{t.ruleTag}</em>} {d.justification}
                </span>
              )}
            </div>
            {kind === 'riposte' && ad && <button onClick={() => onOpen(ad)}>{t.seeAgent}</button>}
            <button className="wa-close" aria-label={t.close} onClick={() => hide(d.id)}>✕</button>
          </div>
        )
      })}
    </div>
  )
}
