import { useEffect, useRef, useState } from 'react'
import { api, type Ad, type AgentEventMessage, type ChunkInfo, type CounterAd, type IngestState, type NewBrandAlert, type Session, type WatchDecision, type WordTuple } from './api'

export type LiveSession = {
  session: Session | null
  ingest: IngestState | null
  words: Record<string, WordTuple[]>
  ads: Ad[]
  chunks: Record<string, ChunkInfo[]>
  alerts: NewBrandAlert[]
  /** Bumped on every ad change: the dashboard refreshes on it. */
  adVersion: number
  /** Bumped on every counter-ad step, per counter-ad: its panel refetches on it. */
  counterAdVersion: Record<string, number>
  /** V9: watch decisions received live (newest first) and watch ripostes ready for approval. */
  watch: WatchDecision[]
  ready: { counterAdId: string; adId: string; competitor: string | null }[]
  /** Bumped on every watch decision or counter-ad change: the "Ripostes" page refreshes on it. */
  riposteVersion: number
  /** V10: every agent event received live (control room), oldest first, last 300. */
  agentFeed: AgentEventMessage[]
  error: string | null
  deleted: boolean
}

/** Merges word lists (HTTP load and SSE can overlap), sorted. Several words may share a start time. */
function mergeWords(a: WordTuple[], b: WordTuple[]): WordTuple[] {
  const last = a.at(-1)
  if (!last || (b[0] && b[0][1] > last[1])) return [...a, ...b]
  const unique = new Map<string, WordTuple>()
  for (const w of [...a, ...b]) unique.set(`${w[1]}|${w[2]}|${w[0]}`, w)
  return [...unique.values()].sort((x, y) => x[1] - y[1] || x[2] - y[2])
}

/** Loads a session over HTTP, then keeps it up to date from the SSE stream (specs/v2). */
export function useLiveSession(id: string): LiveSession {
  const [state, setState] = useState<LiveSession>({
    session: null,
    ingest: null,
    words: {},
    ads: [],
    chunks: {},
    alerts: [],
    adVersion: 0,
    counterAdVersion: {},
    watch: [],
    ready: [],
    riposteVersion: 0,
    agentFeed: [],
    error: null,
    deleted: false,
  })
  const refetchTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    let stop = false
    const timers = refetchTimers.current
    const set = (fn: (s: LiveSession) => LiveSession) => !stop && setState(fn)

    /** Chunk list with fresh signed URLs (new chunks arrive without one over SSE). */
    const refetchChunks = (station: string, delay = 800) => {
      clearTimeout(timers.get(station))
      timers.set(
        station,
        setTimeout(() => {
          api.chunks(id, station).then((list) => set((s) => ({ ...s, chunks: { ...s.chunks, [station]: list } })))
        }, delay),
      )
    }

    const load = async () => {
      try {
        const [session, words, ads] = await Promise.all([api.session(id), api.transcript(id), api.ads(id)])
        const lists = await Promise.all(session.stations.map((st) => api.chunks(id, st.station)))
        const chunks = Object.fromEntries(session.stations.map((st, i) => [st.station, lists[i]!]))
        set((s) => {
          const merged = { ...words }
          for (const [st, list] of Object.entries(s.words)) merged[st] = mergeWords(merged[st] ?? [], list)
          return { ...s, session, words: merged, ads, chunks, error: null }
        })
      } catch (e) {
        set((s) => ({ ...s, error: (e as Error).message }))
      }
    }
    void load()

    const es = api.events(id)
    const on = <T,>(type: string, fn: (data: T) => void) =>
      es.addEventListener(type, (e) => fn(JSON.parse((e as MessageEvent<string>).data) as T))

    on<{ session?: Session; ingest?: IngestState; reset?: boolean }>('demo.state', (d) => {
      if (d.reset) return set((s) => ({ ...s, deleted: true }))
      set((s) => ({
        ...s,
        session: d.session && s.session ? { ...s.session, ...d.session, stations: d.session.stations ?? s.session.stations } : s.session,
        ingest: d.ingest ?? s.ingest,
      }))
    })
    on<ChunkInfo>('chunk.ready', (c) => {
      set((s) => {
        const list = [...(s.chunks[c.station] ?? [])]
        const i = list.findIndex((x) => x.index === c.index)
        if (i >= 0) list[i] = { ...list[i]!, ...c }
        else {
          list.push(c)
          list.sort((a, b) => a.index - b.index)
          refetchChunks(c.station)
        }
        return { ...s, chunks: { ...s.chunks, [c.station]: list } }
      })
    })
    on<{ station: string; words: WordTuple[] }>('transcript.words', (d) => {
      set((s) => {
        // Chunks can finish out of order: mergeWords sorts when needed.
        return { ...s, words: { ...s.words, [d.station]: mergeWords(s.words[d.station] ?? [], d.words) } }
      })
    })
    // Detection events carry no analysis: merge, never drop the brand already known.
    const upsertAd = (ad: Ad) =>
      set((s) => {
        const prev = s.ads.find((a) => a.id === ad.id)
        const ads = s.ads.filter((a) => a.id !== ad.id)
        ads.push({ ...prev, ...ad, brand: ad.brand ?? prev?.brand ?? null })
        ads.sort((a, b) => a.startMs - b.startMs)
        return { ...s, ads, adVersion: s.adVersion + 1 }
      })
    on<Ad>('ad.opened', upsertAd)
    on<Ad>('ad.closed', upsertAd)
    on<Ad>('ad.analyzed', upsertAd)
    const bumpCounterAd = (d: { counterAdId?: string; id?: string }) => {
      const key = d.counterAdId ?? d.id
      if (key) set((s) => ({ ...s, counterAdVersion: { ...s.counterAdVersion, [key]: (s.counterAdVersion[key] ?? 0) + 1 }, riposteVersion: s.riposteVersion + 1 }))
    }
    on<{ counterAdId: string }>('counter_ad.step', bumpCounterAd)
    on<{ id: string }>('counter_ad.ready', bumpCounterAd)
    on<CounterAd & { trigger?: string; ad?: { brand?: { name: string } | null } }>('counter_ad.ready', (c) => {
      if (c.trigger !== 'watch') return
      set((s) => ({ ...s, ready: [{ counterAdId: c.id, adId: c.adId, competitor: null }, ...s.ready.filter((r) => r.counterAdId !== c.id)].slice(0, 5) }))
    })
    on<WatchDecision>('watch.decision', (d) =>
      set((s) => ({ ...s, watch: [d, ...s.watch.filter((w) => w.id !== d.id)].slice(0, 30), riposteVersion: s.riposteVersion + 1 })),
    )
    // V8: an agent working on a counter-ad (riposte agent, critic) refreshes its panel.
    on<AgentEventMessage>('agent.event', (d) => {
      if (d.run?.subjectType === 'counter_ad' && d.run.subjectId) bumpCounterAd({ counterAdId: d.run.subjectId })
      set((s) => ({ ...s, agentFeed: [...s.agentFeed, d].slice(-300) }))
    })
    on<NewBrandAlert>('alert.new_brand', (a) => set((s) => ({ ...s, alerts: [a, ...s.alerts].slice(0, 20) })))

    return () => {
      stop = true
      es.close()
      for (const t of timers.values()) clearTimeout(t)
    }
  }, [id])

  return state
}
