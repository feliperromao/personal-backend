import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CloudFrontClient, CreateInvalidationCommand } from '@aws-sdk/client-cloudfront';
import { getSignedUrl } from '@aws-sdk/cloudfront-signer';
import { BadRequestException, Injectable, Logger, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

const mp4Brands = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'avc1', 'av01', 'dash', 'M4V ']);
const exerciseVideoPath = /^\/exercise-videos\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.mp4$/;
const videoLifetimeMs = 5 * 60_000;

@Injectable()
export class ExerciseVideoStorage implements OnModuleDestroy {
  private readonly logger = new Logger(ExerciseVideoStorage.name);
  private configuration?: { client: S3Client; bucket: string; cloudFront: URL; distributionId: string; invalidation: CloudFrontClient };

  async upload(file: Express.Multer.File): Promise<{ key: string; url: string }> {
    await this.validateMp4(file.path);
    const { client, bucket, cloudFront } = this.getConfiguration();
    const key = `exercise-videos/${randomUUID()}.mp4`;
    const url = new URL(key, cloudFront).href;
    if (!this.viewerUrl(url)) throw new ServiceUnavailableException('A assinatura de vídeos ainda não está configurada.');
    const body = createReadStream(file.path);

    try {
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentLength: file.size,
        ContentType: 'video/mp4',
        CacheControl: 'private, no-store',
      }), { abortSignal: AbortSignal.timeout(120_000) });
      return { key, url };
    } catch {
      this.logger.error('Falha ao enviar um vídeo de exercício ao S3.');
      throw new ServiceUnavailableException('O armazenamento de vídeos está indisponível. Tente novamente.');
    } finally {
      body.destroy();
    }
  }

  async delete(key: string): Promise<void> {
    const { client, bucket, invalidation, distributionId } = this.getConfiguration();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(10_000) });
    await invalidation.send(new CreateInvalidationCommand({
      DistributionId: distributionId,
      InvalidationBatch: { CallerReference: `delete:${key}`, Paths: { Quantity: 1, Items: [`/${key}*`] } },
    }), { abortSignal: AbortSignal.timeout(10_000) });
  }

  isManagedVideo(video?: string): boolean {
    return Boolean(video && URL.canParse(video) && exerciseVideoPath.test(new URL(video).pathname));
  }

  keyFromUrl(video?: string): string | undefined {
    const origin = process.env.CLOUDFRONT_BASE_URL;
    if (!this.isManagedVideo(video) || !origin || !URL.canParse(origin)) return;
    const url = new URL(video);
    if (url.protocol === 'https:' && url.origin === new URL(origin).origin && !url.username && !url.password) {
      return url.pathname.slice(1);
    }
  }

  viewerUrl(video?: string): string | undefined {
    if (!this.isManagedVideo(video)) return video;
    const key = this.keyFromUrl(video);
    const keyPairId = process.env.CLOUDFRONT_PUBLIC_KEY_ID;
    const encodedKey = process.env.CLOUDFRONT_PRIVATE_KEY_BASE64;
    if (!key || !keyPairId || !encodedKey) return undefined;
    const url = new URL(`/${key}`, process.env.CLOUDFRONT_BASE_URL).href;
    try {
      return getSignedUrl({
        url, keyPairId, privateKey: Buffer.from(encodedKey, 'base64'), algorithm: 'SHA256',
        dateLessThan: new Date(Math.floor((Date.now() + videoLifetimeMs) / 1000) * 1000).toISOString(),
      });
    } catch {
      this.logger.warn('Não foi possível assinar a URL do vídeo.');
      return undefined;
    }
  }

  forViewer<T extends { video?: string }>(item: T): T {
    return { ...item, video: this.viewerUrl(item.video) };
  }

  onModuleDestroy() {
    this.configuration?.client.destroy();
    this.configuration?.invalidation.destroy();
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
    const distributionId = process.env.CLOUDFRONT_DISTRIBUTION_ID;
    const cloudFront = URL.canParse(process.env.CLOUDFRONT_BASE_URL || '')
      ? new URL(process.env.CLOUDFRONT_BASE_URL)
      : undefined;

    if (!region || !bucket || !accessKeyId || !secretAccessKey || !distributionId || cloudFront?.protocol !== 'https:' ||
      cloudFront.username || cloudFront.password || cloudFront.pathname !== '/' || cloudFront.search || cloudFront.hash) {
      throw new ServiceUnavailableException('O armazenamento de vídeos ainda não está configurado.');
    }

    const client = new S3Client({
      region,
      credentials: { accessKeyId, secretAccessKey, sessionToken },
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
    const invalidation = new CloudFrontClient({ region: 'us-east-1', credentials: { accessKeyId, secretAccessKey, sessionToken } });
    this.configuration = { client, bucket, cloudFront, distributionId, invalidation };
    return this.configuration;
  }
}
