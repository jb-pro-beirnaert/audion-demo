import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileAsync } from './audio';
import { getSpot, putSpot } from './storage';

export type VoiceSettings = { speakingRate: number; pitch: number };

/** Text-to-speech provider, selected by SPEECH_PROVIDER. Standard synthetic voices only. */
export interface SpeechProvider {
  readonly name: string;
  readonly voice: string;
  synthesize(ssml: string, v: VoiceSettings): Promise<Buffer>;
}

/** Google Cloud TTS (REST, API key), French Neural2 / WaveNet voices. */
class GoogleSpeech implements SpeechProvider {
  readonly name = 'google';
  constructor(
    private readonly apiKey: string,
    readonly voice: string,
  ) {}

  async synthesize(ssml: string, v: VoiceSettings) {
    const res = await fetch(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(this.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { ssml },
        voice: { languageCode: 'fr-FR', name: this.voice },
        audioConfig: { audioEncoding: 'MP3', speakingRate: v.speakingRate, pitch: v.pitch, sampleRateHertz: 44100 },
      }),
    });
    if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { audioContent: string };
    return Buffer.from(body.audioContent, 'base64');
  }
}

/** espeak-ng: offline robotic voice, for development without a Google key. */
class EspeakSpeech implements SpeechProvider {
  readonly name = 'espeak';
  readonly voice = 'fr';

  async synthesize(ssml: string, v: VoiceSettings) {
    const dir = await mkdtemp(join(tmpdir(), 'espeak-'));
    try {
      const wav = join(dir, 'v.wav');
      const mp3 = join(dir, 'v.mp3');
      // espeak-ng reads SSML with -m; its words per minute ≈ 165 at rate 1.
      await execFileAsync('espeak-ng', ['-m', '-v', 'fr', '-s', String(Math.round(165 * v.speakingRate)), '-p', String(Math.max(0, Math.min(99, Math.round(50 + v.pitch * 3)))), '-w', wav, ssml]);
      await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', mp3]);
      return await readFile(mp3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export function speechProvider(): SpeechProvider {
  const choice = process.env.SPEECH_PROVIDER || 'auto';
  const key = process.env.GOOGLE_TTS_API_KEY;
  if (choice === 'google' || (choice === 'auto' && key)) {
    if (!key) throw new Error('SPEECH_PROVIDER=google needs GOOGLE_TTS_API_KEY — add it to the root .env (see .env.example)');
    return new GoogleSpeech(key, process.env.GOOGLE_TTS_VOICE || 'fr-FR-Neural2-B');
  }
  return new EspeakSpeech();
}

/**
 * Synthesis with a cache in Garage, keyed by provider, voice, settings and SSML: a script
 * is synthesised only once (approving a spot never calls the provider again).
 */
export async function synthesizeCached(p: SpeechProvider, ssml: string, v: VoiceSettings) {
  const hash = createHash('sha256').update(JSON.stringify([p.name, p.voice, v.speakingRate, v.pitch, ssml])).digest('hex');
  const key = `tts-cache/${hash}.mp3`;
  const cached = await getSpot(key);
  if (cached) return { audio: cached, cached: true, characters: 0 };
  const audio = await p.synthesize(ssml, v);
  await putSpot(key, audio);
  // Google bills every SSML character, tags included.
  return { audio, cached: false, characters: ssml.length };
}
