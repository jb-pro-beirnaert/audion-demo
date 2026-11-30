import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  type _Object,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Garage buckets (specs/v2). */
export const Buckets = {
  recordings: 'recordings',
  chunks: 'chunks',
  uploads: 'uploads',
  spots: 'spots',
} as const;

const SIGNED_URL_TTL_S = 3600;

/**
 * Garage through the standard S3 SDK. Two clients: one for the containers' network
 * (S3_ENDPOINT), one only to sign URLs the browser opens (S3_PUBLIC_ENDPOINT).
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3: S3Client;
  private readonly publicS3: S3Client;

  constructor(config: ConfigService) {
    const common = {
      region: config.get<string>('S3_REGION') ?? 'garage',
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY_ID'),
        secretAccessKey: config.getOrThrow<string>('S3_SECRET_ACCESS_KEY'),
      },
    };
    this.s3 = new S3Client({ ...common, endpoint: config.getOrThrow<string>('S3_ENDPOINT') });
    this.publicS3 = new S3Client({
      ...common,
      endpoint: config.getOrThrow<string>('S3_PUBLIC_ENDPOINT'),
    });
  }

  /** The front end fetches chunks and spots for Web Audio playback: CORS is required. */
  async onModuleInit() {
    for (const bucket of [Buckets.chunks, Buckets.spots, Buckets.uploads]) {
      await this.s3
        .send(
          new PutBucketCorsCommand({
            Bucket: bucket,
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedOrigins: ['*'],
                  AllowedMethods: ['GET', 'HEAD'],
                  AllowedHeaders: ['*'],
                  ExposeHeaders: ['Content-Length', 'Content-Range'],
                  MaxAgeSeconds: 3600,
                },
              ],
            },
          }),
        )
        .catch((err: Error) => this.logger.warn(`CORS on ${bucket} not set: ${err.message}`));
    }
  }

  async put(bucket: string, key: string, body: Buffer, contentType: string) {
    await this.s3.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async putFile(bucket: string, key: string, file: string, contentType: string) {
    await this.put(bucket, key, await readFile(file), contentType);
  }

  async getBuffer(bucket: string, key: string): Promise<Buffer> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  async download(bucket: string, key: string, file: string) {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    await pipeline(res.Body as Readable, createWriteStream(file));
  }

  async list(bucket: string, prefix = ''): Promise<_Object[]> {
    const out: _Object[] = [];
    let token: string | undefined;
    do {
      const res = await this.s3.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
      );
      out.push(...(res.Contents ?? []));
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  /** Deletes every object under a prefix (session reset). */
  async deletePrefix(bucket: string, prefix: string) {
    const objects = await this.list(bucket, prefix);
    for (let i = 0; i < objects.length; i += 1000) {
      await this.s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objects.slice(i, i + 1000).map((o) => ({ Key: o.Key! })) },
        }),
      );
    }
    return objects.length;
  }

  /** URL the browser can GET for an hour. */
  signedUrl(bucket: string, key: string) {
    return getSignedUrl(this.publicS3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: SIGNED_URL_TTL_S,
    });
  }
}
