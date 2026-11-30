import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Audio duration in ms (ffprobe). */
export async function probeDurationMs(file: string): Promise<number> {
  const { stdout } = await run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    file,
  ]);
  const seconds = Number(stdout.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`Cannot read the duration of ${file}`);
  return Math.round(seconds * 1000);
}

/** Cuts [startMs, startMs + durationMs) into a mono 16 kHz MP3 (enough for speech-to-text). */
export async function cutChunk(file: string, startMs: number, durationMs: number, out: string) {
  await run('ffmpeg', [
    '-v', 'error', '-y',
    '-ss', (startMs / 1000).toFixed(3),
    '-t', (durationMs / 1000).toFixed(3),
    '-i', file,
    '-vn', '-ac', '1', '-ar', '16000',
    '-c:a', 'libmp3lame', '-b:a', '48k',
    out,
  ]);
}
