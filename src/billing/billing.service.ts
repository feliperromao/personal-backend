import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import TrainingsRepository from '@src/@infra/repository/trainings/training.repository';
import { UserRepository } from '@src/@infra/repository/user/user.repository';
import { SubscriptionRepository } from '@src/@infra/repository/subscriptions/subscription.repository';
import { USER_TYPE } from '@src/users/enum/user.type';
import {
  isCheckoutLocked,
  PersonalCheckout,
} from '@src/users/personal-checkout';
import { activeSubscriptionId } from '@src/users/personal-plan-trial';
import { UsersService } from '@src/users/users.service';
import SubscriptionFactory from '@src/subscriptions/subscription.factory';
import { CheckoutCreationRejected, CheckoutNotification, PaymentProvider } from './payment-provider';
import { CheckoutInbox } from './checkout-inbox';

@Injectable()
export class BillingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);
  private timer?: NodeJS.Timeout;
  private reconcileRun?: Promise<void>;

  constructor(
    private readonly users: UserRepository,
    private readonly plans: SubscriptionRepository,
    private readonly usersService: UsersService,
    private readonly provider: PaymentProvider,
    private readonly exercises: ExerciseRepository,
    private readonly trainings: TrainingsRepository,
    private readonly inbox: CheckoutInbox,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.reconcileRun) return;
      this.reconcileRun = this.reconcilePayments().catch(() => {
        this.logger.error('A conciliação de pagamentos será retomada na próxima execução.');
      }).finally(() => { this.reconcileRun = undefined; });
    }, 30_000).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.reconcileRun;
  }

  async listPlans() {
    const plans = await this.plans.findAll();
    return plans
      .map(SubscriptionFactory.create)
      .sort(
        (a, b) =>
          a.price_brl - b.price_brl || a.name.localeCompare(b.name, 'pt-BR'),
      );
  }

  async getStatus(id: string) {
    const personal = await this.getPersonal(id);
    const activePlanId = activeSubscriptionId(personal);
    const checkout = personal.payment_checkout;
    const pendingPlan = personal.pending_subscription_id ?? null;
    const checkoutState =
      checkout && (checkout.state !== 'creating' || isCheckoutLocked(checkout))
        ? checkout.state
        : null;
    return {
      active_plan_id: activePlanId,
      usage: activePlanId ? await this.getUsage(id) : null,
      subscription_id: personal.subscription_id ?? null,
      subscription_trial: personal.subscription_trial ?? null,
      pending_plan_id: pendingPlan,
      can_change_plan:
        !personal.initial_plan_assigned && !isCheckoutLocked(checkout),
      checkout_state: checkoutState,
      checkout_reference: checkoutState ? checkout.reference : null,
      checkout_value:
        pendingPlan && checkout?.state === 'open' ? checkout.value : null,
    };
  }

  private async getUsage(personalId: string) {
    const [students, exercises, trainings] = await Promise.all([
      this.users.countStudents(personalId),
      this.exercises.countByPersonal(personalId),
      this.trainings.countByPersonal(personalId),
    ]);
    return { students, exercises, trainings };
  }

  async selectPlan(id: string, planId: string) {
    await this.usersService.selectPersonalPlan(id, planId);
    return this.getStatus(id);
  }

  async startCheckout(
    id: string,
    planId: string,
  ): Promise<{ url: string | null }> {
    const personal = await this.getPersonal(id);
    if (
      !personal.pending_subscription_id &&
      personal.subscription_id === planId
    )
      return { url: null };
    if (personal.pending_subscription_id !== planId)
      throw new ConflictException(
        'O plano mudou. Recarregue a página e tente novamente.',
      );

    const current = personal.payment_checkout;
    if (current?.state === 'open') {
      this.ensureProvider(current);
      return { url: current.url };
    }
    if (isCheckoutLocked(current))
      throw new ConflictException(
        'O checkout está sendo preparado. Tente novamente em instantes.',
      );

    const plan = await this.plans.findById(personal.pending_subscription_id);
    if (!plan)
      throw new NotFoundException('Plano de assinatura não encontrado.');
    const value = Math.round(plan.price_brl * 100) / 100;
    if (value === 0) {
      const saved = await this.users.updatePersonalIfUnchanged(personal, {
        subscription_id: personal.pending_subscription_id,
        pending_subscription_id: null,
        initial_plan_assigned: false,
        payment_checkout: null,
      });
      if (!saved)
        throw new ConflictException(
          'O plano mudou. Recarregue a página e tente novamente.',
        );
      return { url: null };
    }

    const checkout: PersonalCheckout = {
      reference: `${personal._id.toString()}-${randomUUID()}`,
      provider: this.provider.scope,
      state: 'creating',
      value,
      reservedUntil: new Date(Date.now() + 31 * 60_000),
      nextReconcileAt: new Date(Date.now() + 45_000),
    };
    const reserved = await this.users.updatePersonalIfUnchanged(personal, {
      payment_checkout: checkout,
    });
    if (!reserved)
      throw new ConflictException(
        'O plano mudou. Recarregue a página e tente novamente.',
      );

    let hosted;
    try {
      hosted = await this.provider.createCheckout({
        reference: checkout.reference,
        description: plan.name,
        value,
      });
    } catch (error) {
      if (error instanceof CheckoutCreationRejected) {
        await this.users.updatePersonalIfUnchanged(reserved, { payment_checkout: null });
      }
      throw error;
    }

    const saved = await this.users.updatePersonalIfUnchanged(reserved, {
      payment_checkout: {
        ...checkout,
        state: 'open',
        providerId: hosted.id,
        url: hosted.url,
      },
    });
    if (!saved) {
      const current = await this.users.findPersonalByCheckout(this.provider.scope, hosted.id);
      if (current?.payment_checkout?.reference === checkout.reference) {
        return { url: current.payment_checkout.state === 'open' ? hosted.url : null };
      }
      throw new ConflictException(
        'O plano mudou. Recarregue a página e tente novamente.',
      );
    }
    const processed = await this.processStoredEvent(undefined, hosted.id).catch(() => {
      this.logger.warn('O evento de checkout permanece pendente para conciliação.');
      return false;
    });
    if (processed) {
      const current = await this.users.findPersonalByCheckout(this.provider.scope, hosted.id);
      if (current?.payment_checkout?.state !== 'open') return { url: null };
    }
    return { url: hosted.url };
  }

  async cancelCheckout(id: string) {
    const personal = await this.getPersonal(id);
    const checkout = personal.payment_checkout;
    if (checkout?.state !== 'open') return this.getStatus(id);

    this.ensureProvider(checkout);
    const result = await this.provider.cancelCheckout(checkout.providerId);
    if (result === 'canceled') {
      await this.syncCheckout(checkout.providerId, 'canceled');
    }

    const status = await this.getStatus(id);
    if (
      result === 'inactive' &&
      status.checkout_reference === checkout.reference &&
      status.checkout_state === 'open'
    ) {
      throw new ConflictException(
        'Este checkout já está encerrado na Asaas. Aguarde a atualização do status.',
      );
    }
    return status;
  }

  async processWebhook(
    provider: string,
    headers: Record<string, unknown>,
    body: unknown,
  ): Promise<void> {
    if (provider !== this.provider.name) throw new NotFoundException();
    const event = this.provider.readNotification(headers, body);
    if (!event) return;
    const id = await this.inbox.persist(this.provider.scope, event);
    await this.processStoredEvent(id).catch(() => {
      this.logger.warn('O evento de checkout permanece pendente para conciliação.');
    });
  }

  private async processStoredEvent(id?: string, checkoutId?: string): Promise<boolean> {
    const event = await this.inbox.claim(this.provider.scope, id, checkoutId);
    if (!event) return false;
    let complete = false;
    try {
      complete = await this.syncCheckout(event.checkoutId, event.state, event.id, event.reference);
    } finally {
      await this.inbox.finish(event, complete);
    }
    return true;
  }

  private async reconcilePayments(): Promise<void> {
    for (let index = 0; index < 20; index++) {
      if (!await this.processStoredEvent()) break;
    }
    const personal = await this.users.claimCheckoutReconciliation(this.provider.scope);
    if (!personal?.payment_checkout) return;
    const checkout = personal.payment_checkout;
    const id = await this.provider.findSettledCheckout(checkout.reference, checkout.value);
    if (id) await this.syncCheckout(id, 'paid', undefined, checkout.reference);
  }

  private async syncCheckout(
    checkoutId: string,
    state: CheckoutNotification['state'],
    eventId?: string,
    reference?: string,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const personal = await this.users.findPersonalByCheckout(this.provider.scope, checkoutId)
        ?? (reference && await this.users.findPersonalByCheckoutReference(this.provider.scope, reference));
      const checkout = personal?.toObject().payment_checkout;
      if (!checkout || (checkout.providerId && checkout.providerId !== checkoutId)) return false;
      if (!personal.pending_subscription_id || (eventId && checkout.eventId === eventId)) return true;
      if (state === 'created' && checkout.state !== 'creating') return true;
      if (state !== 'paid' && state !== 'created' && !['open', 'creating'].includes(checkout.state)) return true;
      const payment_checkout = {
        ...checkout,
        state: state === 'created' ? 'open' as const : state,
        providerId: checkoutId,
        ...(state === 'created' && { url: this.provider.checkoutUrl(checkoutId) }),
        eventId,
      };
      if (state !== 'paid') {
        const saved = await this.users.updatePersonalIfUnchanged(personal, {
          payment_checkout,
        });
        if (saved) return true;
        continue;
      }
      const saved = await this.users.updatePersonalIfUnchanged(personal, {
        subscription_id: personal.pending_subscription_id,
        pending_subscription_id: null,
        initial_plan_assigned: false,
        payment_checkout,
        subscription_trial: null,
      });
      if (saved) return true;
    }
    throw new ConflictException(
      'O checkout foi atualizado durante a confirmação.',
    );
  }

  private async getPersonal(id: string) {
    const personal = await this.users.findById(id);
    if (personal?.type !== USER_TYPE.PERSONAL)
      throw new NotFoundException('Personal não encontrado.');
    if (personal.blocked) throw new ForbiddenException('Acesso bloqueado.');
    return personal;
  }

  private ensureProvider(checkout: PersonalCheckout): void {
    if (checkout.provider !== this.provider.scope) {
      throw new ConflictException(
        'Este checkout pertence a outro ambiente de pagamento.',
      );
    }
  }
}
