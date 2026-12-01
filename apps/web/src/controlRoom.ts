// Control room model (specs/v10): turns agent events (live or replayed) into the state of a
// graph of agents — which node works, which hand-off just happened, runs, tokens and cost.

export type NodeId = 'detector' | 'analyst' | 'watch' | 'riposte' | 'critic' | 'voice' | 'human' | 'chat'

export const NODES: NodeId[] = ['detector', 'analyst', 'watch', 'riposte', 'critic', 'voice', 'human', 'chat']

/** Layout in a 1000 × 430 box (node centres). */
export const LAYOUT: Record<NodeId, { x: number; y: number }> = {
  detector: { x: 95, y: 95 },
  analyst: { x: 295, y: 95 },
  watch: { x: 495, y: 95 },
  riposte: { x: 700, y: 95 },
  human: { x: 905, y: 95 },
  chat: { x: 330, y: 330 },
  critic: { x: 600, y: 330 },
  voice: { x: 870, y: 330 },
}

export type EdgeId = 'detector-analyst' | 'analyst-watch' | 'watch-riposte' | 'riposte-human' | 'chat-riposte' | 'riposte-critic' | 'critic-riposte' | 'riposte-voice' | 'voice-human'

export const EDGES: { id: EdgeId; from: NodeId; to: NodeId; bend?: number }[] = [
  { id: 'detector-analyst', from: 'detector', to: 'analyst' },
  { id: 'analyst-watch', from: 'analyst', to: 'watch' },
  { id: 'watch-riposte', from: 'watch', to: 'riposte' },
  { id: 'riposte-human', from: 'riposte', to: 'human' },
  { id: 'chat-riposte', from: 'chat', to: 'riposte' },
  { id: 'riposte-critic', from: 'riposte', to: 'critic', bend: -28 },
  { id: 'critic-riposte', from: 'critic', to: 'riposte', bend: 28 },
  { id: 'riposte-voice', from: 'riposte', to: 'voice' },
  { id: 'voice-human', from: 'voice', to: 'human' },
]

/** The minimum an event needs (live SSE message or timeline row). */
export type FlowEvent = {
  runId: string
  kind: string
  label: string
  at: string
  data: Record<string, unknown> | null
  agent: string
  /** Cumulative cost of the event's run so far (live: from the SSE message; replay: from the runs). */
  runCostUsd?: number
}

export type NodeState = {
  runs: number
  active: number
  label: string | null
  /** Wall-clock (ms) until which the node glows after its last event. */
  glowUntil: number
}

export type RoomState = {
  nodes: Record<NodeId, NodeState>
  /** Edge → wall-clock (ms) until which the hand-off animates. */
  edges: Partial<Record<EdgeId, number>>
  /** Runs seen (to count each once) and running (to know which nodes work). */
  seen: Set<string>
  running: Map<string, NodeId>
  /** Cost of each run (the latest cumulative value seen). */
  runCost: Map<string, { node: NodeId; usd: number }>
  /** Last useful events, newest last (activity feed). */
  feed: (FlowEvent & { node: NodeId })[]
  lastWatchRiposte: number
  lastChat: number
}

const GLOW_MS = 1600
const EDGE_MS = 1400

export function emptyRoom(): RoomState {
  const node = (): NodeState => ({ runs: 0, active: 0, label: null, glowUntil: 0 })
  return {
    nodes: Object.fromEntries(NODES.map((n) => [n, node()])) as Record<NodeId, NodeState>,
    edges: {},
    seen: new Set(),
    running: new Map(),
    runCost: new Map(),
    feed: [],
    lastWatchRiposte: 0,
    lastChat: 0,
  }
}

const AGENT_NODE: Record<string, NodeId> = { detector: 'detector', analyst: 'analyst', watch: 'watch', riposte: 'riposte', critic: 'critic', chat: 'chat' }

/**
 * Applies one event at wall-clock `now` (live: Date.now(); replay: the replay clock).
 * Returns a new state (shallow copies) so React re-renders.
 */
export function applyEvent(prev: RoomState, e: FlowEvent, now: number, opts: { animate: boolean }): RoomState {
  const nodeId = AGENT_NODE[e.agent]
  if (!nodeId) return prev
  const s: RoomState = { ...prev, nodes: { ...prev.nodes }, edges: { ...prev.edges }, feed: prev.feed }
  const touch = (id: NodeId, label?: string) => {
    s.nodes[id] = { ...s.nodes[id], ...(label ? { label } : {}), glowUntil: opts.animate ? now + GLOW_MS : s.nodes[id].glowUntil }
  }
  const pulse = (edge: EdgeId) => {
    if (opts.animate) s.edges[edge] = now + EDGE_MS
  }

  if (!s.seen.has(e.runId)) {
    s.seen = new Set(s.seen).add(e.runId)
    s.nodes[nodeId] = { ...s.nodes[nodeId], runs: s.nodes[nodeId].runs + 1 }
    // Hand-offs into this agent.
    if (nodeId === 'analyst') pulse('detector-analyst')
    if (nodeId === 'watch') pulse('analyst-watch')
    if (nodeId === 'critic') pulse('riposte-critic')
    if (nodeId === 'riposte') {
      if (now - s.lastWatchRiposte < 90_000) pulse('watch-riposte')
      else if (now - s.lastChat < 60_000) pulse('chat-riposte')
    }
  }
  if (e.runCostUsd !== undefined) s.runCost = new Map(s.runCost).set(e.runId, { node: nodeId, usd: e.runCostUsd })

  const ended = e.kind === 'finished' || e.kind === 'failed'
  if (e.kind === 'started' && !ended) {
    s.running = new Map(s.running).set(e.runId, nodeId)
  }
  if (ended && s.running.has(e.runId)) {
    s.running = new Map(s.running)
    s.running.delete(e.runId)
  }
  for (const n of NODES) {
    const active = [...s.running.values()].filter((x) => x === n).length
    if (active !== s.nodes[n].active) s.nodes[n] = { ...s.nodes[n], active }
  }

  touch(nodeId, e.label)
  const tool = typeof e.data?.tool === 'string' ? e.data.tool : null
  if (nodeId === 'riposte' && (tool === 'measure_voice' || tool === 'submit_spot')) {
    if (e.kind === 'tool_call') pulse('riposte-voice')
    touch('voice', e.kind === 'tool_result' ? e.label : 'La voix lit le texte…')
  }
  if (nodeId === 'riposte' && e.kind === 'finished') {
    pulse('voice-human')
    pulse('riposte-human')
    touch('human', 'Spot à écouter et valider')
  }
  if (nodeId === 'critic' && ended) pulse('critic-riposte')
  if (nodeId === 'watch' && e.kind === 'decision' && e.data?.decision === 'riposte') s.lastWatchRiposte = now
  if (nodeId === 'chat') s.lastChat = now

  // Activity feed: what helps understanding (a detector pass that found nothing is not news).
  const quiet = nodeId === 'detector' && e.data?.ads === 0
  if (!quiet && (e.kind !== 'note' || nodeId === 'riposte')) {
    s.feed = [...prev.feed, { ...e, node: nodeId }].slice(-40)
  }
  return s
}

/** Cost per node: the sum of its runs' costs. */
export function nodeCosts(s: RoomState) {
  const costs = Object.fromEntries(NODES.map((n) => [n, 0])) as Record<NodeId, number>
  for (const { node, usd } of s.runCost.values()) costs[node] += usd
  return costs
}

/** Half size of a node card in layout units, to start and end edges at the card borders. */
const HALF = { w: 92, h: 64 }

/** The point where the segment from a's centre towards b leaves a's card. */
export function border(a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const t = Math.min(dx ? HALF.w / Math.abs(dx) : Infinity, dy ? HALF.h / Math.abs(dy) : Infinity)
  return { x: a.x + dx * t, y: a.y + dy * t }
}
