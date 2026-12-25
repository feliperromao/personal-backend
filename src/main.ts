import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { Request } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

const APP_PORT = process.env.PORT || 3020;

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const proxies = process.env.TRUST_PROXY_CIDRS?.split(',').map(value => value.trim()).filter(Boolean);
  if (proxies?.length) app.set('trust proxy', proxies);
  const frontendCors = {
    origin: process.env.FRONTEND_APP_URL || 'http://localhost:3003',
    methods: 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type, Authorization',
    credentials: true,
  };
  app.enableCors((request: Request, callback) => {
    if (request.method === 'GET' && request.path === '/billing/plans' && request.get('Origin') !== frontendCors.origin) {
      callback(null, { origin: '*', methods: 'GET' });
      return;
    }
    callback(null, frontendCors);
  });
  await app.listen(APP_PORT, '0.0.0.0');
  console.log('🚀 Application is running on:', APP_PORT);
}
bootstrap();
