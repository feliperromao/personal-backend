import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import {
  CheckoutCancellation,
  CheckoutCreationRejected,
  CheckoutNotification,
  CheckoutRequest,
  PaymentProvider,
  ProviderCheckout,
} from './payment-provider';

const endpoints = {
  sandbox: {
    api: 'https://api-sandbox.asaas.com/v3',
    checkout: 'https://sandbox.asaas.com',
  },
  production: {
    api: 'https://api.asaas.com/v3',
    checkout: 'https://asaas.com',
  },
};

const eventStates = new Map<string, CheckoutNotification['state']>([
  ['CHECKOUT_CREATED', 'created'],
  ['CHECKOUT_PAID', 'paid'],
  ['CHECKOUT_CANCELED', 'canceled'],
  ['CHECKOUT_EXPIRED', 'expired'],
]);

const checkoutIdPattern = /^[a-zA-Z0-9-]{1,200}$/;
const referencePattern = /^[0-9a-f]{24}-[0-9a-f-]{36}$/;

@Injectable()
export class AsaasPaymentProvider extends PaymentProvider {
  readonly name = 'asaas';
  private readonly environment = process.env.ASAAS_ENVIRONMENT || 'sandbox';
  readonly scope = `${this.name}:${this.environment}`;
  private readonly logger = new Logger(AsaasPaymentProvider.name);

  async createCheckout({
    reference,
    description,
    value,
  }: CheckoutRequest): Promise<ProviderCheckout> {
    const { api, apiKey } = this.getConfig();
    const callbackBase =
      process.env.PAYMENT_RETURN_URL || process.env.FRONTEND_APP_URL;
    let returnUrl: URL;
    try {
      returnUrl = new URL(callbackBase);
      if (
        returnUrl.protocol !== 'https:' ||
        returnUrl.username ||
        returnUrl.password
      ) {
        throw new Error('Invalid return URL');
      }
      if (!process.env.PAYMENT_RETURN_URL || returnUrl.pathname === '/') {
        returnUrl.pathname = '/assinatura';
      }
    } catch {
      throw new ServiceUnavailableException(
        'Configure uma URL pública HTTPS para o retorno do pagamento.',
      );
    }
    returnUrl.searchParams.set('ref', reference);
    const callbackUrl = (result: string) => {
      returnUrl.searchParams.set('checkout', result);
      return returnUrl.href;
    };

    const response = await this.post(`${api}/checkouts`, apiKey, {
      billingTypes: ['PIX', 'CREDIT_CARD'],
      chargeTypes: ['DETACHED'],
      minutesToExpire: 30,
      externalReference: reference,
      callback: {
        successUrl: callbackUrl('retorno'),
        cancelUrl: callbackUrl('cancelado'),
        expiredUrl: callbackUrl('expirado'),
      },
      items: [
        {
          name: description,
          description: 'Ativação do plano no MyPersonal.App',
          quantity: 1,
          value,
        },
      ],
    });
    if ([400, 401, 403, 422].includes(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      throw new CheckoutCreationRejected();
    }
    await this.requireSuccess(response);

    const data = (await response.json().catch(() => null)) as {
      id?: unknown;
      link?: unknown;
    } | null;
    if (typeof data?.id !== 'string' || !checkoutIdPattern.test(data.id)) {
      throw new BadGatewayException('A Asaas não retornou um checkout válido.');
    }
    return {
      id: data.id,
      url: this.isAsaasLink(data.link) ? data.link : this.checkoutUrl(data.id),
    };
  }

  checkoutUrl(id: string): string {
    const { checkout } = this.getConfig();
    const url = new URL('/checkoutSession/show', checkout);
    url.searchParams.set('id', id);
    return url.href;
  }

  async findSettledCheckout(reference: string, expectedValue: number): Promise<string | null> {
    const { api, apiKey } = this.getConfig();
    const url = new URL(`${api}/payments`);
    url.searchParams.set('externalReference', reference);
    url.searchParams.set('limit', '20');
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { accept: 'application/json', access_token: apiKey, 'user-agent': 'MyPersonal.App/1.0' },
        redirect: 'error', signal: AbortSignal.timeout(8_000),
      });
    } catch { throw this.requestError(); }
    await this.requireSuccess(response);
    const result = await response.json() as {
      hasMore?: unknown;
      data?: Array<{
        externalReference?: unknown;
        deleted?: unknown;
        status?: string;
        value?: number;
        checkoutSession?: unknown;
      }>;
    } | null;
    if (!Array.isArray(result?.data) || result.hasMore !== false) return null;
    const checkouts = new Set<string>();
    for (const payment of result.data) {
      if (payment?.externalReference === reference && !payment.deleted &&
          ['CONFIRMED', 'RECEIVED'].includes(payment.status) &&
          Number.isFinite(payment.value) && Math.round(payment.value * 100) === Math.round(expectedValue * 100) &&
          typeof payment.checkoutSession === 'string' && checkoutIdPattern.test(payment.checkoutSession)) {
        checkouts.add(payment.checkoutSession);
      }
    }
    return checkouts.size === 1 ? [...checkouts][0] : null;
  }

  async cancelCheckout(id: string): Promise<CheckoutCancellation> {
    const { api, apiKey } = this.getConfig();
    const response = await this.post(
      `${api}/checkouts/${encodeURIComponent(id)}/cancel`,
      apiKey,
    );
    if (response.status === 400) {
      const data = (await response.json().catch(() => null)) as {
        errors?: Array<{ code?: unknown }>;
      } | null;
      if (
        Array.isArray(data?.errors) &&
        data.errors.some((error) => error?.code === 'invalid_action')
      ) {
        this.logger.warn(
          'A Asaas recusou o cancelamento de um checkout inativo (HTTP 400, invalid_action).',
        );
        return 'inactive';
      }
    }
    await this.requireSuccess(response);
    await response.body?.cancel().catch(() => undefined);
    return 'canceled';
  }

  readNotification(
    headers: Record<string, unknown>,
    body: unknown,
  ): CheckoutNotification | null {
    const token = process.env.ASAAS_WEBHOOK_TOKEN;
    const received = headers['asaas-access-token'];
    if (!this.validWebhookToken(token) || typeof received !== 'string')
      throw new UnauthorizedException();
    const provided = Buffer.from(received);
    const expected = Buffer.from(token);
    if (
      provided.length !== expected.length ||
      !timingSafeEqual(provided, expected)
    )
      throw new UnauthorizedException();

    const data = body as {
      id?: unknown;
      event?: unknown;
      checkout?: { id?: unknown; externalReference?: unknown; callback?: { successUrl?: unknown } };
    } | null;
    if (typeof data?.event !== 'string')
      throw new BadRequestException('Evento de checkout inválido.');
    const state = eventStates.get(data.event);
    if (!state) return null;
    if (
      typeof data.id !== 'string' ||
      !data.id || data.id.length > 200 ||
      typeof data.checkout?.id !== 'string' ||
      !checkoutIdPattern.test(data.checkout.id)
    ) {
      throw new BadRequestException('Evento de checkout sem identificador.');
    }
    const reference = this.checkoutReference(data.checkout.externalReference, data.checkout.callback?.successUrl);
    return { id: data.id, checkoutId: data.checkout.id, state, ...(reference && { reference }) };
  }

  private checkoutReference(value: unknown, callback: unknown): string | undefined {
    if (typeof value === 'string' && referencePattern.test(value)) return value;
    const configured = process.env.PAYMENT_RETURN_URL || process.env.FRONTEND_APP_URL;
    if (!configured || !URL.canParse(configured) || typeof callback !== 'string' || !URL.canParse(callback)) return undefined;
    const expected = new URL(configured);
    const actual = new URL(callback);
    const path = !process.env.PAYMENT_RETURN_URL || expected.pathname === '/' ? '/assinatura' : expected.pathname;
    const ref = actual.searchParams.get('ref');
    if (actual.origin === expected.origin && actual.pathname === path && ref && referencePattern.test(ref)) return ref;
  }

  private getConfig() {
    const apiKey = process.env.ASAAS_API_KEY?.trim();
    const endpoint =
      this.environment === 'sandbox' || this.environment === 'production'
        ? endpoints[this.environment]
        : null;
    if (
      !endpoint ||
      !apiKey ||
      !this.validWebhookToken(process.env.ASAAS_WEBHOOK_TOKEN)
    ) {
      throw new ServiceUnavailableException(
        'O pagamento está indisponível no momento.',
      );
    }
    return { ...endpoint, apiKey };
  }

  private validWebhookToken(token?: string): boolean {
    return Boolean(token && token.length >= 32 && token.length <= 255);
  }

  private isAsaasLink(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        (url.hostname === 'asaas.com' || url.hostname.endsWith('.asaas.com'))
      );
    } catch {
      return false;
    }
  }

  private async post(
    url: string,
    apiKey: string,
    body?: unknown,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'MyPersonal.App/1.0',
          access_token: apiKey,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      this.logger.warn('Falha de comunicação com a API da Asaas.');
      throw this.requestError();
    }
  }

  private async requireSuccess(response: Response): Promise<void> {
    if (response.ok) return;
    this.logger.warn(`A API da Asaas retornou HTTP ${response.status}.`);
    if (!response.bodyUsed) {
      await response.body?.cancel().catch(() => undefined);
    }
    throw this.requestError();
  }

  private requestError(): BadGatewayException {
    return new BadGatewayException(
      'Não foi possível concluir a solicitação na Asaas. Tente novamente.',
    );
  }
}
