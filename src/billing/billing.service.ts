import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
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
import { CheckoutNotification, PaymentProvider } from './payment-provider';

@Injectable()
export class BillingService {
  constructor(
    private readonly users: UserRepository,
    private readonly plans: SubscriptionRepository,
    private readonly usersService: UsersService,
    private readonly provider: PaymentProvider,
    private readonly exercises: ExerciseRepository,
    private readonly trainings: TrainingsRepository,
  ) {}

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
      reservedUntil: new Date(Date.now() + 45_000),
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
      await this.users.updatePersonalIfUnchanged(reserved, {
        payment_checkout: null,
      });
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
    if (!saved)
      throw new ConflictException(
        'O plano mudou. Recarregue a página e tente novamente.',
      );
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
    await this.syncCheckout(event.checkoutId, event.state, event.id);
  }

  private async syncCheckout(
    checkoutId: string,
    state: CheckoutNotification['state'],
    eventId?: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const personal = await this.users.findPersonalByCheckout(
        this.provider.scope,
        checkoutId,
      );
      const checkout = personal?.toObject().payment_checkout;
      if (
        !personal?.pending_subscription_id ||
        !checkout ||
        (eventId && checkout.eventId === eventId)
      )
        return;
      const payment_checkout = {
        ...checkout,
        state,
        eventId,
      };
      if (state !== 'paid') {
        if (checkout.state !== 'open') return;
        const saved = await this.users.updatePersonalIfUnchanged(personal, {
          payment_checkout,
        });
        if (saved) return;
        continue;
      }
      const saved = await this.users.updatePersonalIfUnchanged(personal, {
        subscription_id: personal.pending_subscription_id,
        pending_subscription_id: null,
        initial_plan_assigned: false,
        payment_checkout,
        subscription_trial: null,
      });
      if (saved) return;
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
