import { useEffect, useMemo, useRef } from 'react'
import { formatTime, type Ad, type ChunkInfo, type WordTuple } from '../api'
import { useI18n } from '../i18n'

type W = { text: string; startMs: number; endMs: number; ad: number; adStarts: boolean }
type Line = { kind: 'line'; startMs: number; words: W[] }
type Music = { kind: 'music'; startMs: number; endMs: number; title: string | null }

/** Same grouping as core-api: a new line after . ? ! or a pause longer than 1 s. */
function toLines(words: WordTuple[], ads: Ad[]): Line[] {
  const lines: Line[] = []
  let prev: W | undefined
  for (const [text, startMs, endMs] of words) {
    const ad = ads.findIndex((a) => startMs >= a.startMs && startMs < a.endMs)
    const w: W = { text, startMs, endMs, ad, adStarts: ad >= 0 && prev?.ad !== ad }
    const cur = lines.at(-1)
    if (!cur || !prev || /[.?!]$/.test(prev.text) || startMs - prev.endMs > 1000) {
      lines.push({ kind: 'line', startMs, words: [w] })
    } else {
      cur.words.push(w)
    }
    prev = w
  }
  return lines
}

/** Music chunks (not transcribed) merged into zones, over the part of the timeline they own. */
function musicZones(chunks: ChunkInfo[]): Music[] {
  const zones: Music[] = []
  for (const c of chunks) {
    if (c.status !== 'ignored') continue
    const from = c.index === 0 ? c.startMs : c.startMs + 1000
    const to = c.last ? c.endMs : c.startMs + 29_000
    const last = zones.at(-1)
    if (last && from - last.endMs <= 1000 && (last.title ?? null) === (c.metadataTitle ?? null)) last.endMs = to
    else zones.push({ kind: 'music', startMs: from, endMs: to, title: c.metadataTitle ?? null })
  }
  return zones
}

/** Scrolling transcript of one station: ads highlighted, music zones shown, word being heard underlined. */
export function Transcript(props: {
  words: WordTuple[]
  ads: Ad[]
  chunks: ChunkInfo[]
  currentMs: number | null
  follow: boolean
  onSeek: (ms: number) => void
}) {
  const { t } = useI18n()
  const { words, ads, chunks, currentMs, follow, onSeek } = props
  const items = useMemo(
    () => [...toLines(words, ads), ...musicZones(chunks)].sort((a, b) => a.startMs - b.startMs),
    [words, ads, chunks],
  )
  const box = useRef<HTMLDivElement>(null)
  const now = currentMs ?? -1

  const currentItem = useMemo(() => {
    let i = -1
    for (let k = 0; k < items.length && items[k]!.startMs <= now; k++) i = k
    return i
  }, [items, now])

  useEffect(() => {
    if (!follow) return
    const el =
      currentItem >= 0
        ? box.current?.querySelector(`[data-item="${currentItem}"]`)
        : box.current?.lastElementChild
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [currentItem, follow, items.length])

  if (items.length === 0) return <p className="muted">{t.transcriptEmpty}</p>

  return (
    <div className="transcript" ref={box}>
      {items.map((item, i) =>
        item.kind === 'music' ? (
          <p key={`m${item.startMs}`} data-item={i} className={i === currentItem ? 'music current' : 'music'}>
            <button className="ts" onClick={() => onSeek(item.startMs)}>
              {formatTime(item.startMs)}
            </button>
            ♪ {item.title ? <em lang="fr">{item.title}</em> : t.musicZone} ({formatTime(item.endMs - item.startMs)})
          </p>
        ) : (
          <p key={`l${item.startMs}-${i}`} data-item={i} className={i === currentItem ? 'line current' : 'line'}>
            <button className="ts" onClick={() => onSeek(item.startMs)}>
              {formatTime(item.startMs)}
            </button>
            {item.words.map((w, k) => (
              <span key={k}>
                {w.adStarts && (
                  <span className={`ad-tag c${w.ad % 6}`}>
                    {t.ad} {w.ad + 1}
                  </span>
                )}
                <span
                  className={[w.ad >= 0 ? `ad c${w.ad % 6}` : '', now >= w.startMs && now < w.endMs + 150 ? 'now' : ''].join(' ')}
                >
                  {w.text}
                </span>{' '}
              </span>
            ))}
          </p>
        ),
      )}
    </div>
  )
}
