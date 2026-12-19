import {
  BadRequestException,
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import multer = require('multer');
import { lastValueFrom, Observable, of } from 'rxjs';

const uploadDirectory = resolve('temp', 'exercise-videos');
const maxFileMegabytes = 20;
const maxFileBytes = maxFileMegabytes * 1024 * 1024;

@Injectable()
export class ExerciseVideoUploadInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ExerciseVideoUploadInterceptor.name);

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.is('multipart/form-data')) return next.handle();

    await mkdir(uploadDirectory, { recursive: true, mode: 0o700 });
    const directory = await mkdtemp(join(uploadDirectory, 'upload-'));
    try {
      if (request.destroyed) throw new BadRequestException('O envio do vídeo foi interrompido.');

      const receiveVideo = multer({
        dest: directory,
        // Allow the exact maximum even if the parser flags files at its limit.
        limits: { fileSize: maxFileBytes + 1, files: 1, fields: 5 },
      }).single('video');
      const response = context.switchToHttp().getResponse<Response>();
      await new Promise<void>((resolveUpload, rejectUpload) => {
        receiveVideo(request, response, (error) => {
          if (error?.code === 'LIMIT_FILE_SIZE' || (request.file?.size ?? 0) > maxFileBytes) {
            return rejectUpload(new PayloadTooLargeException(`O vídeo deve ter até ${maxFileMegabytes} MB.`));
          }
          if (!error) return resolveUpload();
          return rejectUpload(new BadRequestException('Não foi possível receber o vídeo. Selecione um arquivo e tente novamente.'));
        });
      });
      return of(await lastValueFrom(next.handle()));
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {
        this.logger.error('Não foi possível apagar um upload temporário de exercício.');
      });
    }
  }
}
