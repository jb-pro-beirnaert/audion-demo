import { useEffect, useMemo, useRef } from 'react'
import { formatTime, type Ad, type WordTuple } from '../api'
import { useI18n } from '../i18n'

type W = { text: string; startMs: number; endMs: number; ad: number; adStarts: boolean }
type Line = { startMs: number; words: W[] }

/** Same grouping as core-api: a new line after . ? ! or a pause longer than 1 s. */
function toLines(words: WordTuple[], ads: Ad[]): Line[] {
  const lines: Line[] = []
  let prev: W | undefined
  for (const [text, startMs, endMs] of words) {
    const ad = ads.findIndex((a) => startMs >= a.startMs && startMs < a.endMs)
    const w: W = { text, startMs, endMs, ad, adStarts: ad >= 0 && prev?.ad !== ad }
    const cur = lines.at(-1)
    if (!cur || !prev || /[.?!]$/.test(prev.text) || startMs - prev.endMs > 1000) {
      lines.push({ startMs, words: [w] })
    } else {
      cur.words.push(w)
    }
    prev = w
  }
  return lines
}

/** Scrolling transcript; ad words are highlighted, the word being played is underlined. */
export function Transcript(props: {
  words: WordTuple[]
  ads: Ad[]
  currentMs: number
  follow: boolean
  onSeek: (ms: number) => void
}) {
  const { t } = useI18n()
  const { words, ads, currentMs, follow, onSeek } = props
  const lines = useMemo(() => toLines(words, ads), [words, ads])
  const box = useRef<HTMLDivElement>(null)

  const currentLine = useMemo(() => {
    let i = -1
    for (let k = 0; k < lines.length && lines[k]!.startMs <= currentMs; k++) i = k
    return i
  }, [lines, currentMs])

  useEffect(() => {
    if (!follow || currentLine < 0) return
    box.current
      ?.querySelector(`[data-line="${currentLine}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [currentLine, follow])

  if (lines.length === 0) return <p className="muted">{t.transcriptEmpty}</p>

  return (
    <div className="transcript" ref={box}>
      {lines.map((line, i) => (
        <p key={line.startMs} data-line={i} className={i === currentLine ? 'line current' : 'line'}>
          <button className="ts" onClick={() => onSeek(line.startMs)}>
            {formatTime(line.startMs)}
          </button>
          {line.words.map((w) => (
            <span key={w.startMs}>
              {w.adStarts && (
                <span className={`ad-tag c${w.ad % 6}`}>
                  {t.ad} {w.ad + 1}
                </span>
              )}
              <span
                className={[
                  w.ad >= 0 ? `ad c${w.ad % 6}` : '',
                  currentMs >= w.startMs && currentMs < w.endMs + 150 ? 'now' : '',
                ].join(' ')}
              >
                {w.text}
              </span>{' '}
            </span>
          ))}
        </p>
      ))}
    </div>
  )
}
