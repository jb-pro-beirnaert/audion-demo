import { airedAt, formatTime, type Ad, type WordTuple } from '../api'
import { useI18n } from '../i18n'

const EXCERPT_WORDS = 24

/** Feed of detected ads across stations, newest first; a click plays the ad on its station. */
export function AdList(props: {
  ads: Ad[]
  words: Record<string, WordTuple[]>
  airedAtBase: Record<string, string | null>
  station: string
  currentMs: number | null
  onSeek: (station: string, ms: number) => void
}) {
  const { t } = useI18n()
  const { ads, words, airedAtBase, station, currentMs, onSeek } = props
  if (ads.length === 0) return <p className="muted">{t.adsEmpty}</p>

  // Colour and number of an ad = its rank in its station, like in the transcript.
  const rank = new Map<string, number>()
  const perStation = new Map<string, number>()
  for (const a of ads) {
    const n = perStation.get(a.station) ?? 0
    rank.set(a.id, n)
    perStation.set(a.station, n + 1)
  }
  const feed = [...ads].sort((a, b) => b.startMs - a.startMs)

  return (
    <ol className="ads">
      {feed.map((ad) => {
        const i = rank.get(ad.id)!
        const inAd = (words[ad.station] ?? []).filter(([, s]) => s >= ad.startMs && s < ad.endMs)
        const excerpt = inAd.slice(0, EXCERPT_WORDS).map(([w]) => w).join(' ')
        const playing = station === ad.station && currentMs !== null && currentMs >= ad.startMs && currentMs < ad.endMs
        const clock = airedAt(airedAtBase[ad.station], ad.startMs)
        return (
          <li key={ad.id}>
            <button className={`ad-card c${i % 6}${playing ? ' playing' : ''}`} onClick={() => onSeek(ad.station, ad.startMs)}>
              <span className="ad-head">
                <span className="station-tag">{ad.station.toUpperCase()}</span>
                <strong>
                  {t.ad} {i + 1}
                </strong>
                <span className="mono">
                  {clock ?? `${formatTime(ad.startMs)}–${formatTime(ad.endMs)}`}
                </span>
                <span className="mono muted">{formatTime(ad.endMs - ad.startMs)}</span>
                <span className={`pill ${ad.status}`}>{ad.status === 'open' ? t.open : t.closed}</span>
                <span className="muted">
                  {t.confidence} {Math.round(ad.confidence * 100)} %
                </span>
              </span>
              <span className="excerpt" lang="fr">
                {excerpt}
                {inAd.length > EXCERPT_WORDS ? '…' : ''}
              </span>
              {ad.cues.length > 0 && (
                <span className="cues" lang="fr">
                  {ad.cues.map((c) => (
                    <q key={c}>{c}</q>
                  ))}
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ol>
  )
}
