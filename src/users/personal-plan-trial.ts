export interface PersonalPlanTrial {
  subscription_id: string;
  expires_at: Date;
}

type PersonalPlan = {
  subscription_id?: string;
  subscription_trial?: PersonalPlanTrial;
};

export function activePlanTrial(personal: PersonalPlan): PersonalPlanTrial | null {
  const trial = personal.subscription_trial;
  return trial && trial.expires_at.getTime() > Date.now() ? trial : null;
}

export function activeSubscriptionId(personal: PersonalPlan): string | null {
  return activePlanTrial(personal)?.subscription_id ?? personal.subscription_id ?? null;
}
