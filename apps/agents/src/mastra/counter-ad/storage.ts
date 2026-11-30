import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { required } from '../env';

/** Garage `spots` bucket (generated spots and the speech cache). Standard S3 SDK. */
export const SPOTS_BUCKET = 'spots';

let client: S3Client | undefined;
const s3 = () =>
  (client ??= new S3Client({
    endpoint: required('S3_ENDPOINT'),
    region: process.env.S3_REGION || 'garage',
    forcePathStyle: true,
    credentials: {
      accessKeyId: required('S3_ACCESS_KEY_ID'),
      secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
    },
  }));

export async function putSpot(key: string, body: Buffer) {
  await s3().send(new PutObjectCommand({ Bucket: SPOTS_BUCKET, Key: key, Body: body, ContentType: 'audio/mpeg' }));
}

export async function getSpot(key: string): Promise<Buffer | null> {
  try {
    await s3().send(new HeadObjectCommand({ Bucket: SPOTS_BUCKET, Key: key }));
  } catch {
    return null;
  }
  const res = await s3().send(new GetObjectCommand({ Bucket: SPOTS_BUCKET, Key: key }));
  return Buffer.from(await res.Body!.transformToByteArray());
}
