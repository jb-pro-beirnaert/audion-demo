/** Input of the Mastra `ad-detection` workflow. Times are absolute ms from the session start. */
export type DetectionRequest = {
  passId: string;
  sessionId: string;
  station: string;
  windowStartMs: number;
  windowEndMs: number;
  /** true when the audio is fully transcribed: nothing comes after windowEndMs. */
  final: boolean;
  lines: { startMs: number; text: string }[];
};

/** Body of the callback POST /agents/detections sent by the workflow. */
export type DetectionCallback = {
  passId: string;
  sessionId: string;
  station: string;
  windowStartMs: number;
  windowEndMs: number;
  final: boolean;
  /** Absent when the pass failed. */
  result?: {
    settledMs: number;
    ads: { startMs: number; endMs: number | null; confidence: number; cues: string[] }[];
    usage: { model: string; inputTokens: number; outputTokens: number; latencyMs?: number };
    traceId?: string;
  };
  error?: string;
};
