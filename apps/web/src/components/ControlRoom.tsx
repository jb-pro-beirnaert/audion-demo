import { useEffect, useMemo, useRef, useState } from 'react'
import { agentCards } from '../agentCards'
import { api, type AgentEventMessage, type AgentRun, type TimelineEvent } from '../api'
import { applyEvent, border, EDGES, emptyRoom, LAYOUT, nodeCosts, NODES, type FlowEvent, type NodeId, type RoomState } from '../controlRoom'
import { useI18n } from '../i18n'

const W = 1000
const H = 430
/** Replay: a silence longer than this (real time, after speed-up) is skipped. */
const MAX_GAP_MS = 1500

const fromTimeline = (e: TimelineEvent, runs: Map<string, AgentRun>): FlowEvent => ({
  runId: e.runId,
  kind: e.kind,
  label: e.label,
  at: e.at,
  data: e.data,
  agent: e.agent,
  ...(e.kind === 'finished' || e.kind === 'failed' ? { runCostUsd: runs.get(e.runId)?.costUsd ?? 0 } : {}),
})

const fromLive = (e: AgentEventMessage): FlowEvent => ({
  runId: e.runId,
  kind: e.kind,
  label: e.label,
  at: e.at,
  data: e.data,
  agent: e.run.agent,
  runCostUsd: e.run.costUsd,
})

/**
 * Replays stored events on a virtual clock running `speed` times faster; a silence longer than
 * MAX_GAP_MS (real time) is skipped. Returns the interval to clear.
 */
function playTimeline(
  events: TimelineEvent[],
  runList: AgentRun[],
  speed: number,
  cb: { onBatch: (batch: FlowEvent[], wall: number) => void; onProgress: (p: number) => void; onEnd: () => void },
) {
  const runs = new Map(runList.map((r) => [r.id, r]))
  const first = Date.parse(events[0]!.at)
  const end = Date.parse(events.at(-1)!.at)
  let i = 0
  let virtual = first
  let last = Date.now()
  return setInterval(() => {
    const wall = Date.now()
    virtual += (wall - last) * speed
    last = wall
    const next = events[i]
    if (next && Date.parse(next.at) - virtual > MAX_GAP_MS * speed) virtual = Date.parse(next.at)
    const batch: FlowEvent[] = []
    while (i < events.length && Date.parse(events[i]!.at) <= virtual) batch.push(fromTimeline(events[i++]!, runs))
    if (batch.length) cb.onBatch(batch, wall)
    cb.onProgress(end > first ? Math.min(1, (virtual - first) / (end - first)) : 1)
    if (i >= events.length) cb.onEnd()
  }, 100)
}

/** A room built from a whole timeline, without animation (the state "so far"). */
function baseline(events: TimelineEvent[], runs: AgentRun[]) {
  const byId = new Map(runs.map((r) => [r.id, r]))
  let room = emptyRoom()
  for (const e of events) room = applyEvent(room, fromTimeline(e, byId), 0, { animate: false })
  return room
}

/**
 * Control room (specs/v10): every agent of the platform as a live graph — who works, who hands
 * off to whom, runs and cost — with a card explaining each agent, an activity feed, and a
 * replay of the session's stored events.
 */
export function ControlRoom(props: { sessionId: string; feed: AgentEventMessage[] }) {
  const { t, lang } = useI18n()
  const cards = agentCards(lang)
  const [room, setRoom] = useState<RoomState>(emptyRoom)
  const [models, setModels] = useState<Record<string, string | null>>({})
  const [selected, setSelected] = useState<NodeId>('riposte')
  const [replay, setReplay] = useState<{ speed: number; progress: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const lastLiveId = useRef(0)
  const ready = useRef(false)

  useEffect(() => {
    api.agentCatalog().then((list) => setModels(Object.fromEntries(list.map((a) => [a.id, a.model]))), () => undefined)
  }, [])

  // Initial state: everything that already happened in the session.
  useEffect(() => {
    let stop = false
    api.agentTimeline(props.sessionId).then((tl) => {
      if (stop) return
      setRoom(baseline(tl.events, tl.runs))
      lastLiveId.current = Math.max(0, ...tl.events.map((e) => e.id))
      ready.current = true
    }, () => undefined)
    return () => {
      stop = true
    }
  }, [props.sessionId])

  // Live: new events animate the graph (ignored while replaying).
  useEffect(() => {
    if (!ready.current || replay) return
    const fresh = props.feed.filter((e) => e.id > lastLiveId.current)
    if (!fresh.length) return
    lastLiveId.current = Math.max(...fresh.map((e) => e.id))
    setRoom((r) => fresh.reduce((acc, e) => applyEvent(acc, fromLive(e), Date.now(), { animate: true }), r))
  }, [props.feed, replay])

  // Glows and hand-offs fade with time.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])

  // Replay: a virtual clock over the stored events, silences skipped.
  const replayTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const stopReplay = () => {
    if (replayTimer.current) clearInterval(replayTimer.current)
    replayTimer.current = null
  }
  useEffect(() => stopReplay, [])
  const startReplay = async (speed: number) => {
    stopReplay()
    const tl = await api.agentTimeline(props.sessionId)
    if (!tl.events.length) return
    setRoom(emptyRoom())
    setReplay({ speed, progress: 0 })
    replayTimer.current = playTimeline(tl.events, tl.runs, speed, {
      onBatch: (batch, wall) => setRoom((r) => batch.reduce((acc, e) => applyEvent(acc, e, wall, { animate: true }), r)),
      onProgress: (progress) => setReplay({ speed, progress }),
      onEnd: stopReplay,
    })
  }
  const backToLive = async () => {
    stopReplay()
    setReplay(null)
    const tl = await api.agentTimeline(props.sessionId)
    setRoom(baseline(tl.events, tl.runs))
    lastLiveId.current = Math.max(0, ...tl.events.map((e) => e.id))
  }

  const costs = useMemo(() => nodeCosts(room), [room])
  const totalRuns = NODES.reduce((s, n) => s + room.nodes[n].runs, 0)
  const totalCost = NODES.reduce((s, n) => s + costs[n], 0)
  const card = cards[selected]
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

  return (
    <div className="control-room">
      <section className="card cr-main">
        <div className="cr-head">
          <div>
            <h3>{t.controlRoom}</h3>
            <p className="muted small">{t.controlRoomHint}</p>
          </div>
          <div className="cr-kpis mono">
            <span>
              {totalRuns} {t.runs}
            </span>
            <span>${totalCost.toFixed(3)}</span>
          </div>
          <div className="cr-mode" role="group" aria-label={t.replaySession}>
            <button aria-pressed={!replay} onClick={() => void backToLive()}>
              ● {t.live}
            </button>
            {[1, 5, 20].map((speed) => (
              <button key={speed} aria-pressed={replay?.speed === speed} onClick={() => void startReplay(speed)}>
                ▶ ×{speed}
              </button>
            ))}
          </div>
        </div>
        {replay && (
          <div className="cr-replay">
            <span className="muted small">
              {t.replaying} ×{replay.speed}
            </span>
            <span className="bar small">
              <span style={{ width: `${Math.round(replay.progress * 100)}%` }} />
            </span>
          </div>
        )}

        <div className="cr-graph-wrap">
        <div className="cr-graph" style={{ aspectRatio: `${W} / ${H}` }}>
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
            <defs>
              <marker id="cr-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" className="cr-arrow" />
              </marker>
            </defs>
            {EDGES.map((e) => {
              const ca = LAYOUT[e.from]
              const cb = LAYOUT[e.to]
              const mx = (ca.x + cb.x) / 2 + (e.bend ?? 0)
              const my = (ca.y + cb.y) / 2 + (e.bend ?? 0)
              // From border to border (towards the curve's control point when bent).
              const a = border(ca, e.bend ? { x: mx, y: my } : cb)
              const b = border(cb, e.bend ? { x: mx, y: my } : ca)
              const d = e.bend ? `M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}` : `M${a.x},${a.y} L${b.x},${b.y}`
              const live = (room.edges[e.id] ?? 0) > now
              return (
                <g key={e.id} className={`cr-edge ${live ? 'live' : ''}`}>
                  <path d={d} className="cr-line" markerEnd="url(#cr-arrow)" />
                  {live && <path d={d} className="cr-flow" />}
                </g>
              )
            })}
          </svg>
          {NODES.map((n) => {
            const s = room.nodes[n]
            const c = cards[n]
            const working = s.active > 0
            const glowing = s.glowUntil > now
            return (
              <button
                key={n}
                className={`cr-node kind-${c.kind} ${working ? 'working' : ''} ${glowing ? 'glow' : ''} ${selected === n ? 'selected' : ''}`}
                style={{ left: `${(LAYOUT[n].x / W) * 100}%`, top: `${(LAYOUT[n].y / H) * 100}%` }}
                onClick={() => setSelected(n)}
              >
                <span className="cr-title">
                  <span aria-hidden>{c.icon}</span> {c.name}
                </span>
                <span className="cr-status">
                  <i aria-hidden /> {working ? `${s.active} ${t.working}` : glowing ? t.justActed : t.idle}
                </span>
                <span className="cr-label" lang="fr">
                  {s.label ?? '—'}
                </span>
                <span className="cr-stats mono">
                  {s.runs > 0 ? `${s.runs} ${t.runsShort}${costs[n] ? ` · $${costs[n].toFixed(3)}` : ''}` : ' '}
                </span>
              </button>
            )
          })}
        </div>
        </div>

        <div className="cr-feed">
          <h4>{t.activity}</h4>
          <ol>
            {[...room.feed].reverse().slice(0, 8).map((e) => (
              <li key={`${e.runId}-${e.at}-${e.kind}-${e.label.length}`}>
                <span className="mono muted">{time(e.at)}</span>
                <span className="cr-badge">
                  {cards[e.node].icon} {cards[e.node].name}
                </span>
                <span lang="fr">{e.label}</span>
              </li>
            ))}
            {room.feed.length === 0 && <li className="muted">{t.activityEmpty}</li>}
          </ol>
        </div>
      </section>

      <aside className="card cr-card">
        <div className="cr-card-head">
          <span className="cr-card-icon" aria-hidden>
            {card.icon}
          </span>
          <div>
            <h3>{card.name}</h3>
            <span className={`cr-kind kind-${card.kind}`}>{t[`kind_${card.kind}`]}</span>
          </div>
        </div>
        {card.mastraId && models[card.mastraId] && <p className="mono muted small">{models[card.mastraId]}</p>}
        <p>{card.role}</p>
        {card.tools.length > 0 && (
          <>
            <h4>{t.toolsTitle}</h4>
            <ul className="cr-chips">
              {card.tools.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </>
        )}
        <h4>{t.guardrailsTitle}</h4>
        <ul className="cr-list">
          {card.guardrails.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <h4>{t.whyTitle}</h4>
        <p className="muted">{card.why}</p>
      </aside>
    </div>
  )
}
