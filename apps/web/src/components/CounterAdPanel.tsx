import { useCallback, useEffect, useState } from 'react'
import type { AgentRunWithEvents } from '../api'
import { api, ssmlToText, type Ad, type CounterAd, type FictionalBrand } from '../api'
import { useI18n } from '../i18n'
import { latestDraft } from '../agentRuns'
import { AgentTimeline } from './AgentTimeline'

const STEPS = ['context', 'strategy', 'copy', 'critic', 'voice', 'approval'] as const

/**
 * Counter-ad (specs/v4, v8): from a competitor ad to a playable spot, approved by a human.
 * Agent mode (V8): the riposte agent's reasoning on the left, live; its result on the right.
 * Steps are shown live (counter_ad.step and agent.event over SSE bump `version`, the panel refetches).
 */
export function CounterAdPanel(props: { ad: Ad; version: Record<string, number>; onClose: () => void; personaBrandId?: string | null }) {
  const { t, sector: sectorName } = useI18n()
  const { ad, version, onClose } = props
  const [brands, setBrands] = useState<FictionalBrand[]>([])
  const [brandId, setBrandId] = useState('')
  const [goal, setGoal] = useState('counter_offer')
  const [format, setFormat] = useState(30)
  const [ca, setCa] = useState<CounterAd | null>(null)
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [voice, setVoice] = useState({ speakingRate: 1.05, pitch: 0 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ text: string; n: number } | null>(null)
  const onRuns = useCallback((runs: AgentRunWithEvents[]) => setDraft(latestDraft(runs)), [])

  useEffect(() => {
    api.fictionalBrands().then((b) => {
      setBrands(b)
      // Prefer the persona (V9), else a fictional brand of the competitor's sector.
      setBrandId((b.find((x) => x.id === props.personaBrandId) ?? b.find((x) => x.sector === ad.sector) ?? b[0])?.id ?? '')
    }, (e: Error) => setError(e.message))
    api.counterAdsFor(ad.id).then((list) => list[0] && setCa(list[0]), () => undefined)
  }, [ad.id, ad.sector, props.personaBrandId])

  const caVersion = ca ? (version[ca.id] ?? 0) : 0
  const caId = ca?.id
  useEffect(() => {
    if (!caId) return
    const timer = setTimeout(() => {
      api.counterAd(caId).then((c) => {
        setCa(c)
        if (c.voice) setVoice({ speakingRate: c.voice.speakingRate, pitch: c.voice.pitch })
      }, () => undefined)
    }, 200)
    return () => clearTimeout(timer)
  }, [caId, caVersion])

  const run = async (fn: () => Promise<CounterAd>) => {
    setBusy(true)
    setError(null)
    try {
      setCa(await fn())
      setEditing(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const stepState = (step: string) => {
    const events = ca?.steps.filter((s) => s.step === step) ?? []
    const last = events.at(-1)
    if (!last) return 'todo'
    if (last.status === 'running') return 'running'
    if (step === 'approval') return ca?.status === 'approved' ? 'done' : ca?.status === 'rejected' ? 'rejected' : 'waiting'
    return 'done'
  }
  const brand = brands.find((b) => b.id === brandId)
  const waiting = ca?.status === 'awaiting_approval'

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={t.counterAd}>
      <div className={`modal-body card stack ${ca?.mode === 'agent' ? 'wide' : ''}`}>
        <div className="card-title">
          <h3>
            {t.counterAd} · <span className="muted">{t.against}</span> {ad.brand?.name ?? t.ad}
          </h3>
          <button onClick={onClose} aria-label={t.close}>
            ✕
          </button>
        </div>

        {!ca ? (
          <div className="stack">
            <p className="muted">{t.counterAdIntro}</p>
            <label className="field">
              <span>{t.fictionalBrand}</span>
              <select value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} — {sectorName(b.sector)}
                  </option>
                ))}
              </select>
            </label>
            {brand?.profile && (
              <p className="muted" lang="fr">
                {brand.profile.positioning} <em>({brand.profile.tone})</em>
              </p>
            )}
            <div className="row">
              <label className="field">
                <span>{t.goal}</span>
                <select value={goal} onChange={(e) => setGoal(e.target.value)}>
                  <option value="counter_offer">{t.goal_counter_offer}</option>
                  <option value="differentiate">{t.goal_differentiate}</option>
                  <option value="same_audience">{t.goal_same_audience}</option>
                </select>
              </label>
              <label className="field">
                <span>{t.format}</span>
                <select value={format} onChange={(e) => setFormat(Number(e.target.value))}>
                  <option value={20}>20 s</option>
                  <option value={30}>30 s</option>
                </select>
              </label>
            </div>
            <button className="primary" disabled={!brandId || busy} onClick={() => run(() => api.createCounterAd(ad.id, { brandId, goal, format }))}>
              {t.generate}
            </button>
          </div>
        ) : (
          <div className={ca.mode === 'agent' ? 'ca-layout' : 'stack'}>
            {ca.mode === 'agent' && <AgentTimeline counterAdId={ca.id} attempt={ca.attempt} version={caVersion} onRuns={onRuns} />}
          <div className="stack ca-result">
            {ca.mode === 'pipeline' && (
              <ol className="ca-steps">
                {STEPS.map((s) => (
                  <li key={s} className={stepState(s)}>
                    {t[`step_${s}`]}
                  </li>
                ))}
              </ol>
            )}
            <p className="ca-status">
              <span className={`pill ca-${ca.status}`}>{t[`ca_${ca.status}`]}</span>
              <span className="muted">
                {ca.brand.name} · {t[`goal_${ca.goal}`]} · {ca.format} s{ca.attempt > 1 ? ` · ${t.attempt} ${ca.attempt}` : ''}
                {ca.mode === 'pipeline' && ca.rewrites > 0 ? ` · ${ca.rewrites} ${t.rewrites}` : ''}
              </span>
            </p>
            {ca.status === 'running' && !ca.ssml && ca.mode === 'agent' &&
              (draft ? (
                <section className="ca-draft">
                  <h4>
                    {t.draft} {draft.n} <span className="muted small">· {t.draftHint}</span>
                  </h4>
                  <p key={draft.n} className="script" lang="fr">
                    {draft.text}
                  </p>
                </section>
              ) : (
                <p className="muted">{t.agentResultSoon}</p>
              ))}
            {ca.error && <p className="error">{ca.error}</p>}

            {ca.angle && (
              <section>
                <h4>
                  {t.angle} : {ca.angle.title}
                </h4>
                <p lang="fr">{ca.angle.idea}</p>
                {ca.justification && (
                  <p className="muted" lang="fr">
                    {ca.justification}
                  </p>
                )}
                {ca.angles && (
                  <p className="muted small">
                    {t.otherAngles} : {ca.angles.filter((a) => a.title !== ca.angle?.title).map((a) => a.title).join(' · ')}
                  </p>
                )}
                {ca.triedAngles.length > 0 && (
                  <p className="muted small">
                    {t.triedAngles} : {ca.triedAngles.join(' · ')}
                  </p>
                )}
              </section>
            )}

            {ca.ssml && (
              <section>
                <h4>{t.script}</h4>
                {editing ? (
                  <textarea lang="fr" rows={7} value={text} onChange={(e) => setText(e.target.value)} />
                ) : (
                  <p className="script" lang="fr">
                    {ssmlToText(ca.ssml)}
                  </p>
                )}
                {ca.voiceDirections && (
                  <p className="muted small" lang="fr">
                    🎙 {ca.voiceDirections}
                  </p>
                )}
              </section>
            )}

            {ca.criticNotes && (
              <section>
                <h4>
                  {t.critic} {ca.criticNotes.pass ? '✓' : '✗'}
                </h4>
                <p className="muted small">
                  {ca.criticNotes.checks.words} {t.words} ({ca.criticNotes.checks.wordRange.join('–')}) · {t.brandMentions}{' '}
                  {ca.criticNotes.checks.brandMentions} · {t.legal} {ca.criticNotes.checks.legalOk ? '✓' : '✗'} · {t.clarityHook}{' '}
                  {ca.criticNotes.judgement.clarity}/{ca.criticNotes.judgement.hook}/{ca.criticNotes.judgement.angleConsistency}
                </p>
                {ca.criticNotes.notes.length > 0 && (
                  <ul className="notes" lang="fr">
                    {ca.criticNotes.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {ca.spotUrl && (
              <section>
                <h4>
                  {t.spotTitle} · {ca.durationS?.toFixed(1)} s{ca.voice?.provider ? ` · ${ca.voice.provider}` : ''}
                </h4>
                <audio key={ca.spotUrl} controls src={ca.spotUrl} />
                {ca.status === 'approved' && (
                  <div className="ca-export">
                    <a className="button primary" href={api.spotDownloadUrl(ca.id)} download>
                      ⤓ {t.downloadSpot}
                    </a>
                    <a className="button" href={api.briefDownloadUrl(ca.id)} download>
                      ⤓ {t.downloadBrief}
                    </a>
                    <span className="muted small">{t.exportHint}</span>
                  </div>
                )}
                <div className="row">
                  <label className="field">
                    <span>
                      {t.voiceSpeed} {voice.speakingRate.toFixed(2)}
                    </span>
                    <input type="range" min={0.8} max={1.3} step={0.05} value={voice.speakingRate} disabled={!waiting}
                      onChange={(e) => setVoice((v) => ({ ...v, speakingRate: Number(e.target.value) }))} />
                  </label>
                  <label className="field">
                    <span>
                      {t.voicePitch} {voice.pitch}
                    </span>
                    <input type="range" min={-6} max={6} step={1} value={voice.pitch} disabled={!waiting}
                      onChange={(e) => setVoice((v) => ({ ...v, pitch: Number(e.target.value) }))} />
                  </label>
                </div>
              </section>
            )}

            {ca.mediaPlan ? (
              <section>
                <h4>{t.mediaPlan}</h4>
                <p lang="fr">
                  {ca.mediaPlan.stations.map((s) => s.toUpperCase()).join(', ')}
                  {ca.mediaPlan.slots.length ? ` · ${ca.mediaPlan.slots.join(', ')}` : ''} · {ca.mediaPlan.airingsPerDay} {t.airingsPerDay}
                </p>
                <p className="muted small" lang="fr">
                  {ca.mediaPlan.rationale}
                </p>
              </section>
            ) : ca.mode === 'pipeline' && ca.airingRecommendation && (
              <section>
                <h4>{t.airing}</h4>
                <p lang="fr">
                  {ca.airingRecommendation.stations.map((s) => s.station.toUpperCase()).join(', ')}
                  {ca.airingRecommendation.slots.length ? ` · ${ca.airingRecommendation.slots.map((s) => s.slot).join(', ')}` : ''}
                </p>
                <p className="muted small" lang="fr">
                  {ca.airingRecommendation.rationale}
                </p>
              </section>
            )}

            <div className="row">
              {waiting && !editing && (
                <>
                  <button className="primary" disabled={busy} onClick={() => run(() => api.decide(ca.id, { decision: 'approve' }))}>
                    ✓ {t.approve}
                  </button>
                  <button disabled={busy} onClick={() => run(() => api.decide(ca.id, { decision: 'reject' }))}>
                    ✕ {t.reject}
                  </button>
                  <button disabled={busy} onClick={() => { setText(ssmlToText(ca.ssml ?? '')); setEditing(true) }}>
                    ✎ {t.editText}
                  </button>
                  <button
                    disabled={busy || (voice.speakingRate === ca.voice?.speakingRate && voice.pitch === ca.voice?.pitch)}
                    onClick={() => run(() => api.decide(ca.id, { decision: 'edit', voice }))}
                  >
                    ♫ {t.applyVoice}
                  </button>
                </>
              )}
              {editing && (
                <>
                  <button className="primary" disabled={busy || !text.trim()} onClick={() => run(() => api.decide(ca.id, { decision: 'edit', text, voice }))}>
                    {t.resynthesize}
                  </button>
                  <button onClick={() => setEditing(false)}>{t.cancel}</button>
                </>
              )}
              {['awaiting_approval', 'rejected', 'failed'].includes(ca.status) && !editing && (
                <button disabled={busy} onClick={() => run(() => api.changeAngle(ca.id))}>
                  ↻ {t.changeAngle}
                </button>
              )}
            </div>
          </div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  )
}
