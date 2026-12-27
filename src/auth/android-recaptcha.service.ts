import { ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';

type AndroidCaptchaAction = 'login' | 'change_password' | 'register_personal';

interface AndroidAssessment {
  tokenProperties?: { valid?: boolean; action?: string; androidPackageName?: string };
  riskAnalysis?: { score?: number };
}

const unavailable = () => new ServiceUnavailableException({
  code: 'RECAPTCHA_UNAVAILABLE',
  message: 'A verificação de segurança do Android está indisponível. Tente novamente mais tarde.',
});

const rejected = () => new ForbiddenException({
  code: 'RECAPTCHA_REJECTED', message: 'Não foi possível confirmar a verificação de segurança. Tente novamente.',
});

@Injectable()
export class AndroidRecaptchaService {
  getPublicConfig() {
    if (!this.isEnabled()) return { enabled: false };
    return { siteKey: this.getConfig().siteKey };
  }

  async verify(token: string | undefined, action: AndroidCaptchaAction): Promise<void> {
    if (!this.isEnabled()) return;
    const { projectId, apiKey, siteKey, packageName } = this.getConfig();
    if (typeof token !== 'string' || !token.trim() || token.length > 8192) throw rejected();
    let assessment: AndroidAssessment;
    try {
      const response = await fetch(`https://recaptchaenterprise.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/assessments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey },
        body: JSON.stringify({ event: { token, siteKey, expectedAction: action } }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) assessment = await response.json();
    } catch {
      throw unavailable();
    }

    if (typeof assessment?.tokenProperties?.valid !== 'boolean') throw unavailable();
    const { valid, action: receivedAction, androidPackageName } = assessment.tokenProperties;
    const score = assessment.riskAnalysis?.score;
    if (!valid || receivedAction !== action || androidPackageName !== packageName ||
      !Number.isFinite(score) || score < 0.5 || score > 1) {
      throw rejected();
    }
  }

  private isEnabled() {
    return process.env.RECAPTCHA_ANDROID_ENABLED?.trim() !== 'false';
  }

  private getConfig() {
    const siteKey = process.env.RECAPTCHA_ANDROID_SITE_KEY?.trim();
    const projectId = process.env.RECAPTCHA_ANDROID_PROJECT_ID?.trim();
    const apiKey = process.env.RECAPTCHA_ANDROID_API_KEY?.trim();
    const packageName = process.env.RECAPTCHA_ANDROID_PACKAGE?.trim() || 'br.app.mypersonal';
    if (!siteKey || !projectId || !apiKey) throw unavailable();
    return { siteKey, projectId, apiKey, packageName };
  }
}
