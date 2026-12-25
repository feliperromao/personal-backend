import { SessionsService } from '@src/auth/sessions/sessions.service';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { USER_TYPE } from '@src/users/enum/user.type';
import { UsersService } from '@src/users/users.service';
import { ReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import request = require('supertest');
import { AdminExercisesController } from './admin-exercises.controller';
import { ExerciseVideoStorage } from './exercise-video-storage.service';
import { ExercisesController } from './exercises.controller';
import { ExercisesService } from './exercises.service';

const mp4 = Buffer.from('00000018667479706d7034320000000069736f6d6d703432', 'hex');
const catalogUrl = '/admin/exercises';
const tempDirectory = resolve('temp', 'exercise-videos');

describe('Exercise video upload', () => {
  let app: INestApplication;
  let existingUploads: string[];
  const repository = {
    create: jest.fn(),
    update: jest.fn(),
    updateDefault: jest.fn(),
    hasVideo: jest.fn(),
    acknowledgeVideoDeletion: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminExercisesController, ExercisesController],
      providers: [
        ExercisesService,
        ExerciseVideoStorage,
        { provide: ExerciseRepository, useValue: repository },
        { provide: SessionsService, useValue: { isActive: async () => true } },
        { provide: JwtService, useValue: { verifyAsync: async (token: string) => ({ sub: token, sid: 'test-session' }) } },
        { provide: UsersService, useValue: {
          findSessionUser: async (id: string) => ({ id, type: id }),
          getSubscriptionLimits: async () => ({ unlimited_exercises: true }),
        } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  beforeEach(async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      AWS_REGION: 'test-region',
      AWS_S3_BUCKET: 'test-exercises',
      AWS_ACCESS_KEY_ID: 'test',
      AWS_SECRET_ACCESS_KEY: 'test',
      CLOUDFRONT_BASE_URL: 'https://videos.example.com',
    });
    existingUploads = await listTemporaryUploads();
    repository.create.mockReset().mockImplementation(async (fields) => ({ _id: 'exercise', ...fields }));
    repository.update.mockReset().mockImplementation(async (_id, fields, video) => ({ _id, ...fields, video }));
    repository.updateDefault.mockReset().mockImplementation(async (_id, fields, video) => ({ _id, ...fields, video }));
    repository.hasVideo.mockReset().mockResolvedValue(false);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await expect(listTemporaryUploads()).resolves.toEqual(existingUploads);
  });

  afterAll(async () => {
    await app?.close();
  });

  function upload(role: USER_TYPE = USER_TYPE.ADMIN, contents = mp4) {
    return request(app.getHttpServer()).post(catalogUrl).set('Authorization', `Bearer ${role}`)
      .field('name', 'Agachamento').field('type', 'LEGS').field('active', 'false')
      .attach('video', contents, { filename: 'agachamento.mp4', contentType: 'video/mp4' });
  }

  function uploadPersonal(contents = mp4) {
    return request(app.getHttpServer()).post('/exercises').set('Authorization', `Bearer ${USER_TYPE.PERSONAL}`)
      .field('name', 'Agachamento').field('type', 'LEGS').field('rest', '30').field('series', '4').field('instructions', '')
      .attach('video', contents, 'video.mp4');
  }

  async function listTemporaryUploads() {
    try {
      return (await readdir(tempDirectory)).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function waitForTemporaryUpload(present: boolean) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const changed = (await listTemporaryUploads()).some((directory) => !existingUploads.includes(directory));
      if (changed === present) return;
      await delay(10);
    }
    throw new Error(`Temporary upload did not become ${present ? 'visible' : 'cleared'}`);
  }

  it('streams a temporary MP4 to S3 and returns the CloudFront URL', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation(async (command: PutObjectCommand) => {
      const body = command.input.Body as ReadStream;
      expect(String(body.path)).toMatch(`${tempDirectory}/upload-`);
      expect(await readFile(body.path)).toEqual(mp4);
      expect(command.input).toMatchObject({ ContentType: 'video/mp4', ContentLength: mp4.length });
      return {};
    });
    const { body } = await upload().expect(201);
    expect(body).toMatchObject({ name: 'Agachamento', active: false, video: expect.stringMatching(/^https:\/\/videos\.example\.com\/exercise-videos\/.+\.mp4$/) });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('accepts MP4 replacement in the admin editor', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const oldKey = 'exercise-videos/a02ef833-3e3c-41b5-bc5c-fd10c8221e56.mp4';
    repository.updateDefault.mockImplementationOnce(async (_id, fields, video) => ({
      _id, ...fields, video, pending_video_deletions: [`https://videos.example.com/${oldKey}`],
    }));
    const { body } = await request(app.getHttpServer()).put(`${catalogUrl}/exercise`)
      .set('Authorization', `Bearer ${USER_TYPE.ADMIN}`).field('name', 'Agachamento').field('type', 'LEGS')
      .attach('video', mp4, 'novo.mp4').expect(200);
    expect(repository.updateDefault).toHaveBeenCalledWith('exercise', expect.objectContaining({ name: 'Agachamento' }), body.video);
    expect(send.mock.lastCall[0]).toBeInstanceOf(DeleteObjectCommand);
    expect(send.mock.lastCall[0].input).toMatchObject({ Key: oldKey });
  });

  it('accepts a trainer upload and parses numeric fields in multipart requests', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const { body } = await uploadPersonal().expect(201);
    expect(body.data).toMatchObject({ personal_id: USER_TYPE.PERSONAL, rest: 30, series: 4, video: expect.any(String) });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('accepts video removal from a trainer and forbids combining it with a replacement', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send');
    const url = '/exercises/exercise';
    const fields = { name: 'Agachamento', type: 'LEGS', rest: 30, series: 4 };
    await request(app.getHttpServer()).put(url).set('Authorization', `Bearer ${USER_TYPE.PERSONAL}`)
      .send({ ...fields, remove_video: true }).expect(200);
    expect(repository.update).toHaveBeenCalledWith('exercise', { ...fields, personal_id: USER_TYPE.PERSONAL }, null);
    await request(app.getHttpServer()).put(url).set('Authorization', `Bearer ${USER_TYPE.PERSONAL}`)
      .field('name', 'Agachamento').field('type', 'LEGS').field('rest', '30').field('series', '4').field('remove_video', 'true')
      .attach('video', mp4, 'novo.mp4').expect(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects uploads without the required role, video URLs, invalid files and invalid metadata', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send');
    await upload(USER_TYPE.PERSONAL).expect(403);
    await upload(USER_TYPE.STUDENT).expect(403);
    await request(app.getHttpServer()).post('/exercises').set('Authorization', `Bearer ${USER_TYPE.STUDENT}`)
      .field('name', 'Agachamento').field('type', 'LEGS').field('rest', '30').field('series', '4')
      .attach('video', mp4, 'video.mp4').expect(403);
    await request(app.getHttpServer()).post('/exercises').set('Authorization', `Bearer ${USER_TYPE.PERSONAL}`)
      .send({ name: 'Agachamento', type: 'LEGS', rest: 30, series: 4, video: 'https://videos.example.com/video.mp4' }).expect(400);
    await request(app.getHttpServer()).post(catalogUrl).set('Authorization', `Bearer ${USER_TYPE.ADMIN}`)
      .send({ name: 'Agachamento', type: 'LEGS', video: 'https://youtu.be/example' }).expect(400);
    await upload(USER_TYPE.ADMIN, Buffer.from('texto')).expect(400);
    await request(app.getHttpServer()).post(catalogUrl).set('Authorization', `Bearer ${USER_TYPE.ADMIN}`)
      .field('name', 'Agachamento').attach('video', mp4, 'video.mp4').expect(400);
    expect(send).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('accepts videos at 20 MB and rejects larger videos before upload to S3', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);
    const maxBytes = 20 * 1024 * 1024;
    const video = Buffer.alloc(maxBytes + 1);
    mp4.copy(video);

    await upload(USER_TYPE.ADMIN, video.subarray(0, maxBytes)).expect(201);
    await upload(USER_TYPE.ADMIN, video).expect(413);
    await uploadPersonal(video.subarray(0, maxBytes)).expect(201);
    await uploadPersonal(video).expect(413);
    expect(send).toHaveBeenCalledTimes(2);
  }, 20_000);

  it('cleans the temporary directory after the client disconnects mid-upload', async () => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const boundary = 'exercise-video-test';
    const upload = httpRequest({
      host: '127.0.0.1', port, method: 'POST', path: catalogUrl,
      headers: {
        Authorization: `Bearer ${USER_TYPE.ADMIN}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': 1_000,
      },
    });
    upload.on('error', () => { /* The client intentionally closes the connection. */ });
    upload.write(`--${boundary}\r\nContent-Disposition: form-data; name="video"; filename="video.mp4"\r\nContent-Type: video/mp4\r\n\r\n`);
    upload.write(mp4);
    try {
      await waitForTemporaryUpload(true);
    } finally {
      upload.destroy();
    }
    await waitForTemporaryUpload(false);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('cleans temporary files when S3 or the database fails', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockRejectedValueOnce(new Error('S3 unavailable') as never);
    await upload().expect(503);
    expect(repository.create).not.toHaveBeenCalled();
    send.mockResolvedValue({} as never);
    repository.create.mockRejectedValueOnce(new Error('Database unavailable'));
    await upload().expect(500);
    expect(send.mock.lastCall[0]).toBeInstanceOf(DeleteObjectCommand);
  });
});
