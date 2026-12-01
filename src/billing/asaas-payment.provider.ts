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
  ['CHECKOUT_PAID', 'paid'],
  ['CHECKOUT_CANCELED', 'canceled'],
  ['CHECKOUT_EXPIRED', 'expired'],
]);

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
    const { api, checkout, apiKey } = this.getConfig();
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
    await this.requireSuccess(response);

    const data = (await response.json().catch(() => null)) as {
      id?: unknown;
      link?: unknown;
    } | null;
    if (typeof data?.id !== 'string' || !data.id) {
      throw new BadGatewayException('A Asaas não retornou um checkout válido.');
    }
    const fallback = new URL('/checkoutSession/show', checkout);
    fallback.searchParams.set('id', data.id);
    return {
      id: data.id,
      url: this.isAsaasLink(data.link) ? data.link : fallback.href,
    };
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
      checkout?: { id?: unknown };
    } | null;
    if (typeof data?.event !== 'string')
      throw new BadRequestException('Evento de checkout inválido.');
    const state = eventStates.get(data.event);
    if (!state) return null;
    if (
      typeof data.id !== 'string' ||
      !data.id ||
      typeof data.checkout?.id !== 'string' ||
      !data.checkout.id
    ) {
      throw new BadRequestException('Evento de checkout sem identificador.');
    }
    return { id: data.id, checkoutId: data.checkout.id, state };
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
