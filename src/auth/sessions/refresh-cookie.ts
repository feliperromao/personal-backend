import { ForbiddenException } from '@nestjs/common';
import type { Request, Response } from 'express';

const secure = process.env.NODE_ENV === 'production';
const name = secure ? '__Host-personal_refresh' : 'personal_refresh';
const options = { httpOnly: true, secure, sameSite: 'lax', path: '/' } as const;

export function readRefreshCookie(request: Request): string | undefined {
  const prefix = `${name}=`;
  return request.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(prefix))?.slice(prefix.length);
}

export function setRefreshCookie(response: Response, refresh: string, expires: Date): void {
  response.cookie(name, refresh, { ...options, expires });
}

export function clearRefreshCookie(response: Response): void {
  response.clearCookie(name, options);
}

export function requireSessionOrigin(request: Request, required = false): void {
  const origin = request.get('origin');
  const configured = process.env.FRONTEND_APP_URL || 'http://localhost:3003';
  if ((!origin && required) || (origin && (!URL.canParse(configured) || origin !== new URL(configured).origin))) {
    throw new ForbiddenException('Origem da sessão não autorizada.');
  }
}
