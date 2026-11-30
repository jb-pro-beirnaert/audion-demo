import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GroqProvider } from './groq.provider.js';
import { TRANSCRIPTION_PROVIDER } from './transcription.types.js';
import { VoxtralProvider } from './voxtral.provider.js';

/** Selects the transcription provider from TRANSCRIPTION_PROVIDER (validated at startup). */
@Module({
  providers: [
    {
      provide: TRANSCRIPTION_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const name = config.get<string>('TRANSCRIPTION_PROVIDER');
        if (name === 'voxtral') {
          return new VoxtralProvider(
            config.getOrThrow('MISTRAL_API_KEY'),
            config.getOrThrow('VOXTRAL_MODEL'),
          );
        }
        if (name === 'groq') {
          return new GroqProvider(
            config.getOrThrow('GROQ_API_KEY'),
            config.getOrThrow('GROQ_TRANSCRIPTION_MODEL'),
          );
        }
        throw new Error(`Unknown transcription provider "${name}"`);
      },
    },
  ],
  exports: [TRANSCRIPTION_PROVIDER],
})
export class TranscriptionModule {}
