import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { BadRequestException, Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

const mp4Brands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'avc1', 'av01', 'dash', 'M4V ']);
const exerciseVideoPath = /^\/exercise-videos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.mp4$/;

@Injectable()
export class ExerciseVideoStorage implements OnModuleDestroy {
  private readonly logger = new Logger(ExerciseVideoStorage.name);
  private configuration?: { client: S3Client; bucket: string; cloudFront: URL };

  async upload(file: Express.Multer.File): Promise<{ key: string; url: string }> {
    await this.validateMp4(file.path);
    const { client, bucket, cloudFront } = this.getConfiguration();
    const key = `exercise-videos/${randomUUID()}.mp4`;
    const body = createReadStream(file.path);

    try {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentLength: file.size,
        ContentType: 'video/mp4',
        CacheControl: 'public, max-age=31536000, immutable',
      }), { abortSignal: AbortSignal.timeout(120_000) });
      return { key, url: new URL(key, cloudFront).href };
    } catch {
      this.logger.error('Falha ao enviar um vídeo de exercício ao S3.');
      throw new ServiceUnavailableException('O armazenamento de vídeos está indisponível. Tente novamente.');
    } finally {
      body.destroy();
    }
  }

  async delete(key: string): Promise<void> {
    const { client, bucket } = this.getConfiguration();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(10_000) });
  }

  keyFromUrl(video?: string): string | undefined {
    const origin = process.env.CLOUDFRONT_BASE_URL;
    if (!video || !origin || !URL.canParse(video) || !URL.canParse(origin)) return;
    const url = new URL(video);
    if (url.origin === new URL(origin).origin && video === `${url.origin}${url.pathname}` && exerciseVideoPath.test(url.pathname)) {
      return url.pathname.slice(1);
    }
  }

  onModuleDestroy() {
    this.configuration?.client.destroy();
  }

  private async validateMp4(path: string): Promise<void> {
    const file = await open(path, 'r');
    try {
      const header = Buffer.alloc(64);
      const { bytesRead } = await file.read(header);
      const boxSize = header.readUInt32BE(0);
      if (bytesRead >= 16 && boxSize >= 16 && header.toString('ascii', 4, 8) === 'ftyp') {
        for (let offset = 8; offset + 4 <= Math.min(bytesRead, boxSize); offset += 4) {
          if (offset !== 12 && mp4Brands.has(header.toString('ascii', offset, offset + 4))) return;
        }
      }
    } finally {
      await file.close();
    }
    throw new BadRequestException('Selecione um vídeo MP4 válido.');
  }

  private getConfiguration() {
    if (this.configuration) return this.configuration;

    const region = process.env.AWS_REGION;
    const bucket = process.env.AWS_S3_BUCKET;
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const sessionToken = process.env.AWS_SESSION_TOKEN || undefined;
    const cloudFront = URL.canParse(process.env.CLOUDFRONT_BASE_URL || '')
      ? new URL(process.env.CLOUDFRONT_BASE_URL)
      : undefined;

    if (!region || !bucket || !accessKeyId || !secretAccessKey || cloudFront?.protocol !== 'https:' ||
      cloudFront.username || cloudFront.password || cloudFront.pathname !== '/' || cloudFront.search || cloudFront.hash) {
      throw new ServiceUnavailableException('O armazenamento de vídeos ainda não está configurado.');
    }

    const client = new S3Client({
      region,
      credentials: { accessKeyId, secretAccessKey, sessionToken },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
    this.configuration = { client, bucket, cloudFront };
    return this.configuration;
  }
}
