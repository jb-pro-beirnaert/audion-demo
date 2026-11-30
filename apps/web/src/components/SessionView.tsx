import { useEffect, useRef, useState } from 'react'
import { api, formatTime, type Ad, type Session, type WordTuple } from '../api'
import { useI18n } from '../i18n'
import { AdList } from './AdList'
import { Transcript } from './Transcript'

const POLL_MS = 2000

/** One session: progress, player, transcript and ads, refreshed by polling (SSE in V2). */
export function SessionView({ id }: { id: string }) {
  const { t } = useI18n()
  const [session, setSession] = useState<Session | null>(null)
  const [words, setWords] = useState<WordTuple[]>([])
  const [ads, setAds] = useState<Ad[]>([])
  const [error, setError] = useState<string | null>(null)
  const [currentMs, setCurrentMs] = useState(0)
  const [follow, setFollow] = useState(true)
  const audio = useRef<HTMLAudioElement>(null)

  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const [s, w, a] = await Promise.all([api.session(id), api.transcript(id), api.ads(id)])
        if (stop) return
        setSession(s)
        setWords(w)
        setAds(a)
        setError(null)
        if (s.status === 'done' || s.status === 'failed') return
      } catch (e) {
        if (!stop) setError((e as Error).message)
      }
      if (!stop) timer = setTimeout(tick, POLL_MS)
    }
    // The parent keys this component by session id: state starts empty for each session.
    void tick()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [id])

  const seek = (ms: number) => {
    const el = audio.current
    if (!el) return
    el.currentTime = ms / 1000
    setCurrentMs(ms)
    void el.play()
  }

  if (!session) return <section className="card">{error ? <p className="error">{error}</p> : <p className="muted">…</p>}</section>

  const ratio = session.chunksTotal ? session.chunksDone / session.chunksTotal : 0
  return (
    <section className="session">
      <header className="card session-head">
        <div>
          <h2 title={session.sourceName}>{session.sourceName}</h2>
          <p className="muted">
            {session.station.toUpperCase()}
            {session.durationMs ? ` · ${formatTime(session.durationMs)}` : ''}
            {session.estimatedCostUsd !== undefined && ` · ${t.cost} $${session.estimatedCostUsd.toFixed(4)}`}
          </p>
        </div>
        <span className={`pill ${session.status}`}>{t[`status_${session.status}`]}</span>
        <div className="progress">
          <div className="bar">
            <div style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
          <span className="muted">
            {t.progress} {session.chunksDone}/{session.chunksTotal || '…'} {t.chunks}
          </span>
        </div>
        {session.error && <p className="error">{session.error}</p>}
        <audio
          ref={audio}
          controls
          preload="metadata"
          src={api.audioUrl(id)}
          onTimeUpdate={(e) => setCurrentMs(e.currentTarget.currentTime * 1000)}
          onSeeked={(e) => setCurrentMs(e.currentTarget.currentTime * 1000)}
        />
      </header>

      <div className="columns">
        <section className="card">
          <div className="card-title">
            <h3>{t.transcript}</h3>
            <label className="check">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
              {t.followPlayback}
            </label>
          </div>
          <Transcript words={words} ads={ads} currentMs={currentMs} follow={follow} onSeek={seek} />
        </section>
        <section className="card">
          <div className="card-title">
            <h3>
              {t.ads} <span className="count">{ads.length}</span>
            </h3>
          </div>
          <AdList ads={ads} words={words} currentMs={currentMs} onSeek={seek} />
        </section>
      </div>
    </section>
  )
}
