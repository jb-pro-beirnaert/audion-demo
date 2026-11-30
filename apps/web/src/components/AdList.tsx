import { formatTime, type Ad, type WordTuple } from '../api'
import { useI18n } from '../i18n'

const EXCERPT_WORDS = 24

/** Detected ads: times, status, confidence, text excerpt; a click seeks to the ad's start. */
export function AdList(props: { ads: Ad[]; words: WordTuple[]; currentMs: number; onSeek: (ms: number) => void }) {
  const { t } = useI18n()
  const { ads, words, currentMs, onSeek } = props
  if (ads.length === 0) return <p className="muted">{t.adsEmpty}</p>

  return (
    <ol className="ads">
      {ads.map((ad, i) => {
        const inAd = words.filter(([, s]) => s >= ad.startMs && s < ad.endMs)
        const excerpt = inAd.slice(0, EXCERPT_WORDS).map(([w]) => w).join(' ')
        const playing = currentMs >= ad.startMs && currentMs < ad.endMs
        return (
          <li key={ad.id}>
            <button className={`ad-card c${i % 6}${playing ? ' playing' : ''}`} onClick={() => onSeek(ad.startMs)}>
              <span className="ad-head">
                <strong>
                  {t.ad} {i + 1}
                </strong>
                <span className="mono">
                  {formatTime(ad.startMs)}–{formatTime(ad.endMs)}
                </span>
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
