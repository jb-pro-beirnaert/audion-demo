// core-api client (proxied under /api by Vite).

export type SessionStatus = 'pending' | 'processing' | 'paused' | 'done' | 'failed'

export type ClockState = { positionMs: number; speed: number; paused: boolean; atUnixMs: number }

export type SessionStation = {
  station: string
  airedAtBase: string | null
  chunksTotal: number | null
  done: boolean
}

export type Session = {
  id: string
  mode: 'upload' | 'recordings' | 'live'
  sourceName: string
  speed: number
  status: SessionStatus
  clock: ClockState | null
  error: string | null
  createdAt: string
  plannedEndAt?: string | null
  stations: SessionStation[]
  detectorState?: { station: string; settledMs: number; continuousMs: number; finished: boolean }[]
  estimatedCostUsd?: number
  /** V9: the fictional advertiser the demo is seen from, and its autopilot. */
  personaBrandId?: string | null
  persona?: Persona | null
  autopilot?: boolean
}

export type Watchlist = { sectors: string[]; brands: string[]; default?: boolean }

/** V9: a fictional advertiser with its watchlist. */
export type Persona = Brand & { profile: { positioning: string; products: string[]; tone: string; watch?: Watchlist } | null; watch?: Watchlist | null }

/** V9: a decision of the watch agent (or of its code rules) on a watched competitor's ad. */
export type WatchDecision = {
  id: string
  sessionId: string
  adId: string
  competitor: string
  status: 'queued' | 'thinking' | 'decided' | 'failed'
  decision: 'riposte' | 'skip' | 'wait' | null
  source: 'agent' | 'rule'
  justification: string | null
  goal: string | null
  format: number | null
  counterAdId: string | null
  agentRunId: string | null
  createdAt: string
  ad: { station: string; airedAt: string | null; offer: string | null; message: string | null; sector: string | null } | null
}

export type RiposteRow = {
  id: string
  adId: string
  status: CounterAd['status']
  trigger: 'user' | 'watch' | 'chat'
  mode: 'agent' | 'pipeline'
  format: number
  goal: string
  angle: { title: string; idea: string } | null
  mediaPlan: CounterAd['mediaPlan']
  durationS: number | null
  brand: string
  competitor: string | null
  station: string
  airedAt: string | null
  offer: string | null
  costUsd: number
  createdAt: string
}

export type Ripostes = { persona: Persona | null; budget: { used: number; limit: number }; decisions: WatchDecision[]; counterAds: RiposteRow[] }

export type IngestState = {
  state: 'idle' | 'preparing' | 'running' | 'paused' | 'finished'
  clock?: ClockState
  stations?: { station: string; durationMs: number; chunks: number; emitted: number; finished: boolean; error?: string }[]
}

export type DemoState = { session: Session | null; ingest: IngestState | null; speeds: number[] }

export type Brand = { id: string; name: string; advertiser: string; sector: string; fictional: boolean }

export type Ad = {
  id: string
  sessionId: string
  station: string
  startMs: number
  endMs: number
  status: 'open' | 'closed'
  confidence: number
  cues: string[]
  airedAt?: string | null
  langfuseTraceId?: string | null
  // Analysis (V3); free text in French
  analysisStatus?: 'pending' | 'done' | 'failed' | null
  brand?: Brand | null
  sector?: string | null
  type?: 'spot' | 'host_read' | null
  message?: string | null
  offer?: string | null
  target?: string | null
  callToAction?: string | null
  legalMentions?: boolean | null
  analysisTraceId?: string | null
}

export type NewBrandAlert = { brand: string; advertiser: string; sector: string; station: string; airedAt: string | null; adId: string }

export type Dashboard = {
  period: { from: string | null; to: string | null }
  options: { stations: string[]; sectors: string[] }
  totals: { airings: number; analysed: number; durationMs: number }
  shareOfVoice: {
    sector: string
    airings: number
    durationMs: number
    brands: { brand: string; airings: number; durationMs: number; share: number }[]
  }[]
  timeline: { id: string; station: string; airedAt: string; durationMs: number; brand: string | null; sector: string | null }[]
  alerts: {
    kind: 'new_advertiser' | 'doubling'
    brand: string
    sector: string | null
    station?: string
    at?: string
    before?: number
    after?: number
  }[]
}

export type DashboardFilters = { sessionId?: string; station?: string; sector?: string; from?: string; to?: string }

export type FictionalBrand = Brand & { profile: { positioning: string; products: string[]; tone: string } | null }

export type CounterAdStep = { step: string; status: string; at: string; data: Record<string, unknown> }

export type CounterAd = {
  id: string
  adId: string
  brandId: string
  brand: Brand
  goal: 'counter_offer' | 'differentiate' | 'same_audience'
  format: 20 | 30
  attempt: number
  status: 'running' | 'awaiting_approval' | 'approved' | 'rejected' | 'failed'
  angle: { title: string; idea: string } | null
  angles: { title: string; idea: string }[] | null
  justification: string | null
  triedAngles: string[]
  ssml: string | null
  voiceDirections: string | null
  criticNotes: {
    notes: string[]
    pass: boolean
    average: number
    checks: { words: number; wordRange: [number, number]; brandMentions: number; legalOk: boolean; competitorNamed: boolean }
    judgement: { clarity: number; hook: number; angleConsistency: number }
  } | null
  rewrites: number
  durationS: number | null
  voice: { speakingRate: number; pitch: number; provider?: string } | null
  airingRecommendation: {
    airings: number
    stations: { station: string; count: number }[]
    slots: { slot: string; count: number }[]
    rationale: string
  } | null
  steps: CounterAdStep[]
  /** V8: agent (riposte agent with tools) or pipeline (fixed V4 chain). */
  mode: 'agent' | 'pipeline'
  mediaPlan: { stations: string[]; slots: string[]; airingsPerDay: number; rationale: string } | null
  agentRunId: string | null
  spotUrl: string | null
  langfuseTraceId: string | null
  error: string | null
}

/** V8: one event of an agent run (note, tool call, tool result, hand-off, decision…). */
export type AgentEvent = {
  id: number
  runId: string
  seq: number
  kind: 'started' | 'note' | 'tool_call' | 'tool_result' | 'decision' | 'handoff' | 'finished' | 'failed'
  label: string
  data: Record<string, unknown> | null
  at: string
}

export type AgentRun = {
  id: string
  agent: string
  sessionId: string | null
  parentRunId: string | null
  subjectType: string | null
  subjectId: string | null
  attempt: number | null
  status: 'running' | 'done' | 'failed'
  label: string | null
  steps: number
  toolCalls: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  langfuseTraceId: string | null
  startedAt: string
  endedAt: string | null
}

export type AgentRunWithEvents = AgentRun & { events: AgentEvent[] }

/** V10: an event of the session timeline, with its run's agent, parent and subject. */
export type TimelineEvent = AgentEvent & { agent: string; parentRunId: string | null; subjectType: string | null; subjectId: string | null }

/** SSE `agent.event`: the event and its run after the update. */
export type AgentEventMessage = AgentEvent & { run: AgentRun }

export type EvalResult = { name: string; at: string; model?: string; scores?: Record<string, number>; runs?: Record<string, unknown>[]; traceId?: string | null }

export type BehindTheScenes = {
  scope: string
  evals: Record<string, EvalResult>
  audio: { hours: number; chunks: number; speechChunks: number }
  costs: {
    totalUsd: number
    perAudioHourUsd: number | null
    byService: { service: string; provider: string; model: string; usd: number; calls: number; avgLatencyMs: number | null; units: number; unit: string; perAudioHourUsd: number | null }[]
  }
  transcriptionCache: { transcribed: number; fromCache: number }
  traces: {
    ads: { id: string; brand: string | null; station: string; airedAt: string | null; detector: string | null; analyst: string | null }[]
    counterAds: { id: string; brand: string; status: string; trace: string | null }[]
  }
}

export type Replay = { station: string; startMs: number; endMs: number; chunks: { index: number; startMs: number; endMs: number; last: boolean; url: string }[] }

export type ChunkInfo = {
  station: string
  index: number
  startMs: number
  endMs: number
  type: 'speech' | 'music' | 'failed'
  status: 'pending' | 'transcribed' | 'ignored' | 'failed'
  last: boolean
  url?: string | null
  /** V7: stream title (live), e.g. "Artist - Title" */
  metadataTitle?: string | null
}

/** [word, startMs, endMs] */
export type WordTuple = [string, number, number]

export type Collection = {
  collection: string
  stations: { station: string; files: number; from: string | null; to: string | null }[]
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
    throw new Error(body?.message ?? `HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

const post = <T>(path: string, body?: unknown) =>
  fetch(`/api${path}`, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => json<T>(r))

export const api = {
  sessions: () => fetch('/api/sessions').then((r) => json<Session[]>(r)),
  session: (id: string) => fetch(`/api/sessions/${id}`).then((r) => json<Session>(r)),
  transcript: (id: string) =>
    fetch(`/api/sessions/${id}/transcript`).then((r) => json<Record<string, WordTuple[]>>(r)),
  ads: (id: string) => fetch(`/api/sessions/${id}/ads`).then((r) => json<Ad[]>(r)),
  chunks: (id: string, station: string) =>
    fetch(`/api/sessions/${id}/stations/${station}/chunks`).then((r) => json<ChunkInfo[]>(r)),
  recordings: () => fetch('/api/recordings').then((r) => json<Collection[]>(r)),
  demoState: () => fetch('/api/demo/state').then((r) => json<DemoState>(r)),
  start: (collection: string, stations: string[], speed: number, personaBrandId?: string) =>
    post<DemoState>('/demo/start', { collection, stations, speed, personaBrandId }),
  startLive: (stations: string[], personaBrandId?: string) => post<DemoState>('/demo/start', { mode: 'live', stations, personaBrandId }),
  personas: () => fetch('/api/personas').then((r) => json<Persona[]>(r)),
  updateWatch: (sessionId: string, body: { autopilot?: boolean; personaBrandId?: string }) =>
    fetch(`/api/sessions/${sessionId}/watch`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) =>
      json<{ autopilot: boolean; personaBrandId: string | null; persona: Persona | null }>(r),
    ),
  ripostes: (sessionId: string) => fetch(`/api/sessions/${sessionId}/ripostes`).then((r) => json<Ripostes>(r)),
  agentCatalog: () => fetch('/api/agents/catalog').then((r) => json<{ id: string; name: string; model: string | null; description: string | null }[]>(r)),
  agentTimeline: (sessionId: string) =>
    fetch(`/api/sessions/${sessionId}/agent-events`).then((r) => json<{ runs: AgentRun[]; events: TimelineEvent[] }>(r)),
  stations: () => fetch('/api/demo/stations').then((r) => json<{ name: string; label: string; streamUrl: string | null }[]>(r)),
  resetAll: () => post<{ reset: string[]; ms: number }>('/demo/reset', { all: true }),
  behindTheScenes: (sessionId?: string) =>
    fetch(`/api/behind-the-scenes${sessionId ? `?sessionId=${sessionId}` : ''}`).then((r) => json<BehindTheScenes>(r)),
  pause: () => post<DemoState>('/demo/pause'),
  resume: () => post<DemoState>('/demo/resume'),
  stop: () => post<DemoState>('/demo/stop'),
  speed: (speed: number) => post<DemoState>('/demo/speed', { speed }),
  reset: (sessionId?: string) => post<{ reset: string | null }>('/demo/reset', { sessionId }),
  dashboard: (f: DashboardFilters) =>
    fetch(`/api/dashboard?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][])}`).then((r) =>
      json<Dashboard>(r),
    ),
  replay: (adId: string) => fetch(`/api/ads/${adId}/replay`).then((r) => json<Replay>(r)),
  reanalyse: (adId: string) => post<{ started: boolean }>(`/ads/${adId}/analyze`),
  config: () =>
    fetch('/api/config').then((r) => json<{ langfuseBaseUrl: string; langfuseProjectId: string | null; liveEnabled?: boolean }>(r)),
  fictionalBrands: () => fetch('/api/brands/fictional').then((r) => json<FictionalBrand[]>(r)),
  counterAdsFor: (adId: string) => fetch(`/api/ads/${adId}/counter-ads`).then((r) => json<CounterAd[]>(r)),
  counterAd: (id: string) => fetch(`/api/counter-ads/${id}`).then((r) => json<CounterAd>(r)),
  createCounterAd: (adId: string, body: { brandId: string; goal: string; format: number }) =>
    post<CounterAd>(`/ads/${adId}/counter-ads`, body),
  decide: (id: string, body: { decision: 'approve' | 'reject' | 'edit'; text?: string; voice?: { speakingRate: number; pitch: number } }) =>
    post<CounterAd>(`/counter-ads/${id}/decision`, body),
  changeAngle: (id: string) => post<CounterAd>(`/counter-ads/${id}/change-angle`),
  agentRunsFor: (subjectType: string, subjectId: string, attempt?: number) =>
    fetch(`/api/agent-runs?${new URLSearchParams({ subjectType, subjectId, ...(attempt !== undefined ? { attempt: String(attempt) } : {}) })}`).then((r) =>
      json<AgentRunWithEvents[]>(r),
    ),
  spotDownloadUrl: (id: string) => `/api/counter-ads/${id}/spot.mp3`,
  briefDownloadUrl: (id: string) => `/api/counter-ads/${id}/brief.md`,
  events: (sessionId: string) => new EventSource(`/api/events?sessionId=${sessionId}`),
  /** Upload with progress (fetch has no upload progress). */
  upload: (file: File, station: string, onProgress: (ratio: number) => void) =>
    new Promise<{ id: string }>((resolve, reject) => {
      const form = new FormData()
      form.append('station', station)
      form.append('file', file)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/uploads')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
      xhr.onload = () => {
        try {
          const body = JSON.parse(xhr.responseText) as { id?: string; message?: string }
          if (xhr.status < 300 && body.id) resolve({ id: body.id })
          else reject(new Error(body.message ?? `HTTP ${xhr.status}`))
        } catch {
          reject(new Error(`HTTP ${xhr.status}`))
        }
      }
      xhr.onerror = () => reject(new Error('Network error'))
      xhr.send(form)
    }),
}

/** Position of the simulated clock now, interpolated from the last snapshot. */
export function clockNow(clock: ClockState | null | undefined, now = Date.now()) {
  if (!clock) return 0
  return clock.paused ? clock.positionMs : clock.positionMs + (now - clock.atUnixMs) * clock.speed
}

export const formatTime = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** Radio air times are shown in French time, whatever the viewer's time zone. */
export const PARIS = 'Europe/Paris'

/** Wall-clock time of a position, when the station has a known air time. */
export const airedAt = (base: string | null | undefined, ms: number) =>
  base
    ? new Date(new Date(base).getTime() + ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: PARIS })
    : null

/** Link to a Langfuse trace (project-scoped when LANGFUSE_PROJECT_ID is known). */
export const traceUrl = (cfg: { langfuseBaseUrl: string; langfuseProjectId: string | null } | null, traceId?: string | null) =>
  cfg && traceId
    ? cfg.langfuseProjectId
      ? `${cfg.langfuseBaseUrl}/project/${cfg.langfuseProjectId}/traces/${traceId}`
      : `${cfg.langfuseBaseUrl}/trace/${traceId}`
    : null

/** Fixed sector → colour slot (validated categorical palette, docs: dataviz skill). Colour follows the sector, never its rank. */
const SECTOR_SLOT: Record<string, number> = {
  retail: 1,
  telecom: 2,
  fast_food: 3,
  food_beverage: 4,
  entertainment_media: 5,
  energy: 6,
  automotive: 7,
  gambling: 8,
}
export const sectorColor = (sector: string | null | undefined) =>
  sector && SECTOR_SLOT[sector] ? `var(--series-${SECTOR_SLOT[sector]})` : 'var(--series-other)'

/** Plain text of the SSML script (what the voice reads). */
export const ssmlToText = (ssml: string) =>
  ssml
    .replace(/<break[^>]*>|<\/(s|p)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*/g, '\n')
    .trim()
