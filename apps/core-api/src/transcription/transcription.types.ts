/** A transcribed word; times are relative to the start of the transcribed audio file. */
export type TranscribedWord = { word: string; startMs: number; endMs: number };

export type TranscriptionResult = {
  words: TranscribedWord[];
  audioSeconds: number;
  provider: string;
  model: string;
};

/** A speech-to-text provider (Voxtral in V1; Groq joins in V2). Input audio is French radio. */
export interface TranscriptionProvider {
  readonly name: string;
  readonly model: string;
  transcribe(filePath: string): Promise<TranscriptionResult>;
}

export const TRANSCRIPTION_PROVIDER = Symbol('TRANSCRIPTION_PROVIDER');
