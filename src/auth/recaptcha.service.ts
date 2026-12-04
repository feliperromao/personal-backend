import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

type RecaptchaAction = 'login' | 'register_personal' | 'change_password';

interface GoogleVerification {
  success?: boolean;
  action?: string;
  hostname?: string;
  score?: number;
  'error-codes'?: string[];
}

const unavailable = () => new ServiceUnavailableException({
  code: 'RECAPTCHA_UNAVAILABLE',
  message: 'A verificação de segurança está indisponível no momento. Tente novamente em instantes.',
});

const rejected = () => new ForbiddenException({
  code: 'RECAPTCHA_REJECTED',
  message: 'Não foi possível confirmar a verificação de segurança. Tente novamente.',
});

@Injectable()
export class RecaptchaService {
  getPublicConfig() {
    const { siteKey } = this.getConfig();
    return { siteKey };
  }

  async verify(token: unknown, action: RecaptchaAction): Promise<void> {
    if (typeof token !== 'string' || !token.trim() || token.length > 8192) {
      throw rejected();
    }
    const { secretKey, hostname } = this.getConfig();

    let verification: GoogleVerification | undefined;
    try {
      const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        body: new URLSearchParams({ secret: secretKey, response: token }),
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (response.ok) verification = await response.json();
    } catch {
      throw unavailable();
    }

    if (!verification || typeof verification.success !== 'boolean') throw unavailable();
    const errors = verification['error-codes'];
    if (errors !== undefined && !Array.isArray(errors)) throw unavailable();
    if (errors?.some((code) => ['missing-input-secret', 'invalid-input-secret', 'Over free quota.'].includes(code))) {
      throw unavailable();
    }
    if (
      !verification.success || errors?.length || verification.action !== action ||
      verification.hostname !== hostname || typeof verification.score !== 'number' ||
      verification.score < 0.5 || verification.score > 1
    ) {
      throw rejected();
    }
  }

  private getConfig() {
    const siteKey = process.env.RECAPTCHA_SITE_KEY?.trim();
    const secretKey = process.env.RECAPTCHA_SECRET_KEY?.trim();
    const origin = process.env.FRONTEND_APP_URL || 'http://localhost:3003';
    if (!siteKey || !secretKey || !URL.canParse(origin)) throw unavailable();
    const { hostname } = new URL(origin);
    if (!hostname) throw unavailable();
    return { siteKey, secretKey, hostname };
  }
}
