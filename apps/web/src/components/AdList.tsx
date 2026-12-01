import { useState } from 'react'
import { airedAt, formatTime, sectorColor, traceUrl, type Ad, type WordTuple } from '../api'
import { useI18n } from '../i18n'

const EXCERPT_WORDS = 24
type Cfg = { langfuseBaseUrl: string; langfuseProjectId: string | null } | null

/**
 * Feed of detected ads across stations, newest first. Each card shows the analysis
 * (brand, sector, type, offer…); a click plays the ad in its context, "Replay" plays it alone.
 */
export function AdList(props: {
  ads: Ad[]
  words: Record<string, WordTuple[]>
  airedAtBase: Record<string, string | null>
  station: string
  currentMs: number | null
  config: Cfg
  onSeek: (station: string, ms: number) => void
  onReplay: (ad: Ad) => void
  onCounterAd: (ad: Ad) => void
  /** V9: ads of a competitor the persona watches are marked. */
  isCompetitor?: (ad: Ad) => boolean
}) {
  const { t, sector: sectorName } = useI18n()
  const { ads, words, airedAtBase, station, currentMs, config, onSeek, onReplay, onCounterAd } = props
  const [open, setOpen] = useState<string | null>(null)
  if (ads.length === 0) return <p className="muted">{t.adsEmpty}</p>

  // Colour and number of an ad = its rank in its station, like in the transcript.
  const rank = new Map<string, number>()
  const perStation = new Map<string, number>()
  for (const a of ads) {
    const n = perStation.get(a.station) ?? 0
    rank.set(a.id, n)
    perStation.set(a.station, n + 1)
  }
  const feed = [...ads].sort((a, b) => (b.airedAt ?? '').localeCompare(a.airedAt ?? '') || b.startMs - a.startMs)

  return (
    <ol className="ads">
      {feed.map((ad) => {
        const i = rank.get(ad.id)!
        const inAd = (words[ad.station] ?? []).filter(([, s]) => s >= ad.startMs && s < ad.endMs)
        const excerpt = inAd.slice(0, EXCERPT_WORDS).map(([w]) => w).join(' ')
        const playing = station === ad.station && currentMs !== null && currentMs >= ad.startMs && currentMs < ad.endMs
        const clock = airedAt(airedAtBase[ad.station], ad.startMs)
        const expanded = open === ad.id
        const detectorTrace = traceUrl(config, ad.langfuseTraceId)
        const analystTrace = traceUrl(config, ad.analysisTraceId)
        return (
          <li key={ad.id} className={`ad-item c${i % 6}${playing ? ' playing' : ''}${props.isCompetitor?.(ad) ? ' competitor' : ''}`}>
            <button className="ad-card" onClick={() => onSeek(ad.station, ad.startMs)}>
              <span className="ad-head">
                <span className="station-tag">{ad.station.toUpperCase()}</span>
                {ad.brand ? (
                  <strong className="brand">{ad.brand.name}</strong>
                ) : (
                  <strong>
                    {t.ad} {i + 1}
                  </strong>
                )}
                {props.isCompetitor?.(ad) && <span className="competitor-tag">{t.competitorTag}</span>}
                {ad.sector && (
                  <span className="sector">
                    <i style={{ background: sectorColor(ad.sector) }} aria-hidden />
                    {sectorName(ad.sector)}
                  </span>
                )}
                {ad.type && <span className="muted">{ad.type === 'host_read' ? t.hostRead : t.spot}</span>}
                <span className="mono">{clock ?? formatTime(ad.startMs)}</span>
                <span className="mono muted">{formatTime(ad.endMs - ad.startMs)}</span>
                {ad.status === 'open' && <span className="pill open">{t.open}</span>}
                {ad.analysisStatus === 'pending' && <span className="muted">{t.analysing}</span>}
              </span>
              {ad.offer ? (
                <span className="offer" lang="fr">
                  {ad.offer}
                </span>
              ) : (
                <span className="excerpt" lang="fr">
                  {excerpt}
                  {inAd.length > EXCERPT_WORDS ? '…' : ''}
                </span>
              )}
            </button>
            <div className="ad-actions">
              <button onClick={() => onReplay(ad)} disabled={ad.status === 'open'}>
                ▶ {t.replay}
              </button>
              <button aria-expanded={expanded} onClick={() => setOpen(expanded ? null : ad.id)}>
                {expanded ? t.less : t.details}
              </button>
              <button className="counter" onClick={() => onCounterAd(ad)} disabled={!ad.brand || ad.status !== 'closed'}>
                ⚡ {t.counterAd}
              </button>
            </div>
            {expanded && (
              <dl className="ad-details">
                {ad.brand && (
                  <>
                    <dt>{t.advertiser}</dt>
                    <dd>{ad.brand.advertiser}</dd>
                  </>
                )}
                {ad.message && (
                  <>
                    <dt>{t.message}</dt>
                    <dd lang="fr">{ad.message}</dd>
                  </>
                )}
                {ad.offer && (
                  <>
                    <dt>{t.offer}</dt>
                    <dd lang="fr">{ad.offer}</dd>
                  </>
                )}
                {ad.target && (
                  <>
                    <dt>{t.target}</dt>
                    <dd lang="fr">{ad.target}</dd>
                  </>
                )}
                {ad.callToAction && (
                  <>
                    <dt>{t.cta}</dt>
                    <dd lang="fr">{ad.callToAction}</dd>
                  </>
                )}
                {ad.legalMentions !== null && ad.legalMentions !== undefined && (
                  <>
                    <dt>{t.legal}</dt>
                    <dd>{ad.legalMentions ? t.yes : t.no}</dd>
                  </>
                )}
                <dt>{t.position}</dt>
                <dd className="mono">
                  {formatTime(ad.startMs)}–{formatTime(ad.endMs)} · {t.confidence} {Math.round(ad.confidence * 100)} %
                </dd>
                {ad.cues.length > 0 && (
                  <>
                    <dt>{t.cues}</dt>
                    <dd className="cues" lang="fr">
                      {ad.cues.map((c) => (
                        <q key={c}>{c}</q>
                      ))}
                    </dd>
                  </>
                )}
                <dt>Langfuse</dt>
                <dd>
                  {detectorTrace && (
                    <a href={detectorTrace} target="_blank" rel="noreferrer">
                      {t.detectorTrace}
                    </a>
                  )}
                  {analystTrace && (
                    <>
                      {' · '}
                      <a href={analystTrace} target="_blank" rel="noreferrer">
                        {t.analystTrace}
                      </a>
                    </>
                  )}
                </dd>
              </dl>
            )}
          </li>
        )
      })}
    </ol>
  )
}
