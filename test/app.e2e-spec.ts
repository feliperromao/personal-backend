import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { randomBytes } from 'node:crypto';
import * as request from 'supertest';
import { startAuthenticatedMongo } from './authenticated-mongo';

describe('AppController (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer;

  beforeAll(async () => {
    const database = await startAuthenticatedMongo();
    mongo = database.mongo;
    Object.assign(process.env, {
      APP_KEY: randomBytes(32).toString('hex'),
      MONGODB_URI: database.uri,
      MONGODB_NAME: 'app-e2e-test',
    });
    const { AppModule } = await import('../src/app.module');
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  }, 60_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await mongo?.stop();
    }
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect({ status: 'running', message: "It's work" });
  });
});
