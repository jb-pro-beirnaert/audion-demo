import { useEffect, useMemo, useRef, useState } from 'react'
import { airedAt, api, clockNow, formatTime, sectorColor, type Ad, type Session } from '../api'
import { useI18n } from '../i18n'
import { ChunkPlayer } from '../player'
import { useLiveSession } from '../useLiveSession'
import { AdList } from './AdList'
import { BehindTheScenes } from './BehindTheScenes'
import { OPEN_COUNTER_AD } from './ChatPanel'
import { ControlRoom } from './ControlRoom'
import { CounterAdPanel } from './CounterAdPanel'
import { Dashboard } from './Dashboard'
import { RipostesView } from './RipostesView'
import { Transcript } from './Transcript'
import { PersonaBar, WatchFeed } from './WatchBar'

/** The player runs this far behind processing, so ads are highlighted as you hear them. */
const PLAYBACK_DELAY_MS = 45_000

/** One session: stations, live player, transcript and ads, kept live over SSE. */
export function SessionView({ id }: { id: string }) {
  const { t, sector: sectorName } = useI18n()
  const live = useLiveSession(id)
  const [view, setView] = useState<'live' | 'dashboard' | 'ripostes' | 'agents' | 'notifs' | 'bts'>('live')
  const [patch, setPatch] = useState<Partial<Session>>({})
  const [counterFor, setCounterFor] = useState<Ad | null>(null)
  const [config, setConfig] = useState<{ langfuseBaseUrl: string; langfuseProjectId: string | null } | null>(null)
  useEffect(() => {
    api.config().then(setConfig, () => setConfig(null))
  }, [])
  // V10: the chat can start a riposte and asks us to show it.
  const adsRef = useRef<Ad[]>([])
  useEffect(() => {
    const open = (e: Event) => {
      const id = (e as CustomEvent<{ adId: string }>).detail.adId
      const ad = adsRef.current.find((a) => a.id === id)
      if (ad) setCounterFor(ad)
    }
    window.addEventListener(OPEN_COUNTER_AD, open)
    return () => window.removeEventListener(OPEN_COUNTER_AD, open)
  }, [])
  const { ingest, words, ads, chunks } = live
  useEffect(() => {
    adsRef.current = ads
  }, [ads])
  const session = useMemo(() => (live.session ? { ...live.session, ...patch } : null), [live.session, patch])
  const [station, setStation] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [heardMs, setHeardMs] = useState<number | null>(null)
  const [follow, setFollow] = useState(true)
  const [player] = useState(() => new ChunkPlayer())
  const [playing, setPlaying] = useState(false)
  // Notifications seen when the tab was last open; the tab badge shows the rest.
  const notifCount = live.alerts.length + live.watch.length + live.ready.length
  const [seenNotifs, setSeenNotifs] = useState(0)
  const unseen = view === 'notifs' ? 0 : Math.max(0, notifCount - seenNotifs)
  const show = (v: typeof view) => {
    if (view === 'notifs' || v === 'notifs') setSeenNotifs(notifCount)
    setView(v)
  }

  const current = station ?? session?.stations[0]?.station ?? null

  // Clock interpolation and playhead, 4 times per second.
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
      setHeardMs(player.position())
      setPlaying(player.playing)
    }, 250)
    return () => clearInterval(timer)
  }, [player])

  useEffect(() => () => player.clear(), [player])

  // Feed the player with the selected station's chunks (signed URLs).
  const playable = useMemo(
    () =>
      (current ? (chunks[current] ?? []) : []).flatMap((c) =>
        c.url ? [{ index: c.index, startMs: c.startMs, endMs: c.endMs, last: c.last, url: c.url }] : [],
      ),
    [chunks, current],
  )
  useEffect(() => player.setChunks(playable), [player, playable])

  const finished = session?.status === 'done' || session?.mode === 'upload'
  const lastClock = ingest?.clock ?? session?.clock
  // A finished session's clock never moves again, whatever its last snapshot says.
  const clockMs = clockNow(session?.status === 'done' && lastClock ? { ...lastClock, paused: true } : lastClock, now)
  const isLive = session?.mode === 'live'

  const listenLive = () => void player.play(finished ? 0 : Math.max(0, clockMs - PLAYBACK_DELAY_MS))
  const seek = (st: string, ms: number) => {
    if (st !== current) {
      player.clear()
      setStation(st)
      // Chunks of the new station are loaded by the effect above before the first tick.
      setTimeout(() => void player.play(ms), 50)
    } else {
      void player.play(ms)
    }
  }
  /** Plays one ad alone, from its start to its end (signed URLs from GET /ads/:id/replay). */
  const replay = async (ad: Ad) => {
    const r = await api.replay(ad.id)
    if (ad.station !== current) {
      player.clear()
      setStation(ad.station)
    }
    player.setChunks(r.chunks)
    void player.play(r.startMs, r.endMs)
  }
  const switchStation = (st: string) => {
    const pos = player.position()
    player.clear()
    setStation(st)
    if (pos != null) setTimeout(() => void player.play(pos), 50)
  }

  const airedAtBase = useMemo(
    () => Object.fromEntries((session?.stations ?? []).map((s) => [s.station, s.airedAtBase])),
    [session],
  )

  if (live.deleted) return <section className="card empty"><p className="muted">{t.sessionDeleted}</p></section>
  if (!session)
    return <section className="card">{live.error ? <p className="error">{live.error}</p> : <p className="muted">…</p>}</section>

  const stationAds = ads.filter((a) => a.station === current)
  // V9: ads of a competitor the persona watches (listed brand, any spelling, or watched sector).
  const watch = session.persona?.watch ?? session.persona?.profile?.watch ?? null
  const keyOf = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const watchedKeys = new Set((watch?.brands ?? []).map(keyOf))
  const isCompetitor = (ad: Ad) =>
    Boolean(watch && ad.brand && !ad.brand.fictional && (watchedKeys.has(keyOf(ad.brand.name)) || (ad.sector && watch.sectors.includes(ad.sector))))
  const progress = (st: string) => {
    const list = chunks[st] ?? []
    const done = list.filter((c) => c.status !== 'pending').length
    const total = ingest?.stations?.find((s) => s.station === st)?.chunks || session.stations.find((s) => s.station === st)?.chunksTotal || list.length
    return { done, total, ratio: total ? done / total : 0 }
  }
  const heardClock = current && heardMs !== null ? airedAt(airedAtBase[current], heardMs) : null

  return (
    <section className="session">
      <header className="card session-head">
        <div>
          <h2 title={session.sourceName}>{session.sourceName}</h2>
          <p className="muted">
            {session.mode === 'recordings' ? `×${session.speed} · ` : isLive ? '● LIVE · ' : ''}
            {t.clock} {formatTime(clockMs)}
            {ingest?.state === 'preparing' ? ` · ${t.preparing}` : ''}
            {session.plannedEndAt && ['processing', 'pending'].includes(session.status)
              ? ` · ${t.remaining} ${formatTime(Math.max(0, new Date(session.plannedEndAt).getTime() - now))}`
              : ''}
            {session.estimatedCostUsd !== undefined && ` · ${t.cost} $${session.estimatedCostUsd.toFixed(4)}`}
          </p>
        </div>
        <span className={`pill ${session.status}`}>{t[`status_${session.status}`]}</span>
        {session.error && <p className="error">{session.error}</p>}
        <PersonaBar session={session} onChange={(p) => setPatch((x) => ({ ...x, ...p }))} />

        <div className="station-tabs" role="tablist">
          {session.stations.map((s) => {
            const p = progress(s.station)
            return (
              <button key={s.station} role="tab" aria-selected={s.station === current} onClick={() => switchStation(s.station)}>
                <strong>{s.station.toUpperCase()}</strong>
                <span className="bar small">
                  <span style={{ width: `${Math.round(p.ratio * 100)}%` }} />
                </span>
                <span className="muted">
                  {p.done}/{p.total || '…'} · {ads.filter((a) => a.station === s.station).length} {t.adsShort}
                </span>
              </button>
            )
          })}
        </div>

        <div className="player">
          {playing ? (
            <button onClick={() => player.stop()}>■ {t.stop}</button>
          ) : (
            <button className="primary" onClick={listenLive}>
              ▶ {finished ? t.listen : t.listenLive}
            </button>
          )}
          <span className="mono">
            {heardMs !== null ? `${formatTime(heardMs)}${heardClock ? ` · ${heardClock}` : ''}` : '—'}
          </span>
          {!finished && <span className="muted">{t.delayHint}</span>}
        </div>
      </header>

      <div className="tabs view-tabs" role="tablist">
        <button role="tab" aria-selected={view === 'live'} onClick={() => show('live')}>
          {t.viewLive}
        </button>
        <button role="tab" aria-selected={view === 'dashboard'} onClick={() => show('dashboard')}>
          {t.viewDashboard}
        </button>
        <button role="tab" aria-selected={view === 'ripostes'} onClick={() => show('ripostes')}>
          {t.viewRipostes}
          {live.watch.some((w) => w.status === 'thinking') && <span className="tab-dot" aria-hidden />}
        </button>
        <button role="tab" aria-selected={view === 'agents'} onClick={() => show('agents')}>
          {t.viewAgents}
        </button>
        <button role="tab" aria-selected={view === 'notifs'} onClick={() => show('notifs')}>
          {t.viewNotifs}
          {unseen > 0 && <span className="tab-badge">{unseen}</span>}
        </button>
        <button role="tab" aria-selected={view === 'bts'} onClick={() => show('bts')}>
          {t.viewBts}
        </button>
      </div>

      {counterFor && (
        <CounterAdPanel
          ad={ads.find((a) => a.id === counterFor.id) ?? counterFor}
          version={live.counterAdVersion}
          onClose={() => setCounterFor(null)}
          personaBrandId={session.personaBrandId}
        />
      )}

      {view === 'agents' ? (
        <ControlRoom sessionId={id} feed={live.agentFeed} />
      ) : view === 'ripostes' ? (
        <RipostesView sessionId={id} version={live.riposteVersion} ads={ads} onOpen={setCounterFor} />
      ) : view === 'notifs' ? (
        <section className="card notifs">
          {notifCount === 0 && <p className="muted">{t.noNotifs}</p>}
          {(live.watch.length > 0 || live.ready.length > 0) && (
            <>
              <h3>{t.watchDecisions}</h3>
              <WatchFeed decisions={live.watch} ready={live.ready} ads={ads} onOpen={setCounterFor} />
            </>
          )}
          {live.alerts.length > 0 && (
            <>
              <h3>{t.newBrands}</h3>
              <div className="toasts">
                {live.alerts.map((a) => (
                  <p key={a.adId} className="toast">
                    <i style={{ background: sectorColor(a.sector) }} aria-hidden /> ✦ {t.newBrandToast} : <strong>{a.brand}</strong>{' '}
                    <span className="muted">
                      {sectorName(a.sector)} · {a.station.toUpperCase()}
                    </span>
                  </p>
                ))}
              </div>
            </>
          )}
        </section>
      ) : view === 'bts' ? (
        <BehindTheScenes sessionId={id} version={live.adVersion} config={config} />
      ) : view === 'dashboard' ? (
        <Dashboard
          sessionId={id}
          version={live.adVersion}
          persona={session.persona && watch ? { name: session.persona.name, sectors: watch.sectors, brands: watch.brands } : null}
        />
      ) : (
      <div className="columns">
        <section className="card">
          <div className="card-title">
            <h3>
              {t.transcript} · {current?.toUpperCase()}
            </h3>
            <label className="check">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
              {t.followPlayback}
            </label>
          </div>
          <Transcript
            words={current ? (words[current] ?? []) : []}
            ads={stationAds}
            chunks={current ? (chunks[current] ?? []) : []}
            currentMs={heardMs}
            follow={follow}
            onSeek={(ms) => current && seek(current, ms)}
          />
        </section>
        <section className="card">
          <div className="card-title">
            <h3>
              {t.ads} <span className="count">{ads.length}</span>
            </h3>
          </div>
          <AdList
            ads={ads}
            words={words}
            airedAtBase={airedAtBase}
            station={current ?? ''}
            currentMs={heardMs}
            config={config}
            onSeek={seek}
            onReplay={(ad) => void replay(ad)}
            onCounterAd={setCounterFor}
            isCompetitor={isCompetitor}
          />
        </section>
      </div>
      )}
    </section>
  )
}
