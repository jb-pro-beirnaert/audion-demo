import { useEffect, useState } from 'react'
import { api, type Ad, type Ripostes } from '../api'
import { useI18n } from '../i18n'

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '—'

/**
 * "Ripostes" page (specs/v9): every competitor ad the persona looked at, what was decided and
 * why (watch agent, code rule or human), and the resulting spots — to download and air.
 */
export function RipostesView(props: { sessionId: string; version: number; ads: Ad[]; onOpen: (ad: Ad) => void }) {
  const { t } = useI18n()
  const [data, setData] = useState<Ripostes | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      api.ripostes(props.sessionId).then(
        (d) => {
          setData(d)
          setError(null)
        },
        (e: Error) => setError(e.message),
      )
    }, 300)
    return () => clearTimeout(timer)
  }, [props.sessionId, props.version])

  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="muted">…</p>

  const caByAd = new Map(data.counterAds.map((c) => [c.adId, c]))
  const decidedAds = new Set(data.decisions.map((d) => d.adId))
  // Rows: every watch decision (with its riposte if any), then the ripostes asked by hand.
  const rows = [
    ...data.decisions.map((d) => ({ key: d.id, decision: d, ca: d.counterAdId ? data.counterAds.find((c) => c.id === d.counterAdId) : caByAd.get(d.adId) })),
    ...data.counterAds.filter((c) => !decidedAds.has(c.adId)).map((c) => ({ key: c.id, decision: null, ca: c })),
  ]
  const ripostes = data.counterAds.length
  const skipped = data.decisions.filter((d) => d.decision === 'skip').length
  const cost = data.counterAds.reduce((s, c) => s + c.costUsd, 0)

  return (
    <div className="stack ripostes">
      <section className="card ripostes-head">
        <div>
          <h3>
            {t.ripostesTitle} {data.persona ? `· ${data.persona.name}` : ''}
          </h3>
          <p className="muted small">{t.ripostesHint}</p>
        </div>
        <div className="kpis">
          <div className="kpi">
            <strong>{data.decisions.length}</strong>
            <span className="muted small">{t.adsExamined}</span>
          </div>
          <div className="kpi">
            <strong>{ripostes}</strong>
            <span className="muted small">{t.ripostesCount}</span>
          </div>
          <div className="kpi">
            <strong>{skipped}</strong>
            <span className="muted small">{t.skippedCount}</span>
          </div>
          <div className="kpi">
            <strong>
              {data.budget.used}/{data.budget.limit}
            </strong>
            <span className="muted small">{t.budgetToday}</span>
          </div>
          <div className="kpi">
            <strong>${cost.toFixed(3)}</strong>
            <span className="muted small">{t.agentsCost}</span>
          </div>
        </div>
      </section>

      {rows.length === 0 && (
        <section className="card empty">
          <p className="muted">{t.ripostesEmpty}</p>
        </section>
      )}

      <ol className="riposte-list">
        {rows.map(({ key, decision: d, ca }) => {
          const adId = d?.adId ?? ca?.adId ?? ''
          const ad = props.ads.find((a) => a.id === adId)
          const competitor = d?.competitor ?? ca?.competitor ?? '—'
          const station = d?.ad?.station ?? ca?.station ?? ''
          const airedAt = d?.ad?.airedAt ?? ca?.airedAt ?? null
          const offer = d?.ad?.offer ?? ca?.offer ?? null
          const kind = d ? (d.status === 'decided' ? d.decision : d.status) : 'user'
          return (
            <li key={key} className={`riposte-row ${kind}`}>
              <div className="rr-ad">
                <span className="station-tag">{station.toUpperCase()}</span> <strong>{competitor}</strong>{' '}
                <span className="muted small">{time(airedAt)}</span>
                {offer && (
                  <p className="small" lang="fr">
                    {offer}
                  </p>
                )}
              </div>
              <div className="rr-decision">
                <span className={`decision-tag ${kind}`}>{t[`decision_${kind ?? 'user'}`]}</span>
                <span className="muted small">
                  {d ? (d.source === 'rule' ? t.byRule : t.byWatchAgent) : ca?.trigger === 'chat' ? t.byChat : t.byHuman}
                </span>
                {d?.justification && (
                  <p className="small clamp" lang="fr" title={d.justification} onClick={(e) => e.currentTarget.classList.toggle('open')}>
                    {d.justification}
                  </p>
                )}
              </div>
              <div className="rr-spot">
                {ca ? (
                  <>
                    <span className={`pill ca-${ca.status}`}>{t[`ca_${ca.status}`]}</span>
                    {ca.angle && (
                      <p className="small" lang="fr">
                        « {ca.angle.title} »
                      </p>
                    )}
                    {ca.mediaPlan && (
                      <p className="muted small" lang="fr">
                        {ca.mediaPlan.stations.map((s) => s.toUpperCase()).join(', ')} · {ca.mediaPlan.slots.join(', ')} · {ca.mediaPlan.airingsPerDay} {t.airingsPerDay}
                      </p>
                    )}
                    <div className="row">
                      {ad && <button onClick={() => props.onOpen(ad)}>{t.openRiposte}</button>}
                      {ca.status === 'approved' && (
                        <>
                          <a className="button" href={api.spotDownloadUrl(ca.id)} download>
                            ⤓ MP3
                          </a>
                          <a className="button" href={api.briefDownloadUrl(ca.id)} download>
                            ⤓ Brief
                          </a>
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="muted small">—</span>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
