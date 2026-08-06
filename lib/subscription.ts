import { createClient } from '@/lib/supabase/server';
import type { PlanId } from '@/lib/plans';

export interface CurrentBuilder {
  id: string;
  plan: PlanId;
  subscription_status: string;
  stripe_customer_id: string | null;
  business_name: string;
  slug: string;
}

/**
 * The signed-in user's builder row, resolved through profiles.builder_id.
 * Returns null when there is no session. Reads honour RLS (builders_select_own).
 */
export async function getCurrentBuilder(): Promise<CurrentBuilder | null> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('builder_id')
    .eq('id', user.id)
    .single();
  if (!profile) return null;

  const { data: builder } = await supabase
    .from('builders')
    .select('id, plan, subscription_status, stripe_customer_id, business_name, slug')
    .eq('id', profile.builder_id)
    .single();

  return (builder as CurrentBuilder) ?? null;
}

/**
 * The signed-in builder's plan, defaulting to 'free' when signed out or on any
 * lookup miss. This is the renamed getUserPlan() — the plan lives on the
 * business, not the login.
 */
export async function getBuilderPlan(): Promise<PlanId> {
  const builder = await getCurrentBuilder();
  return builder?.plan ?? 'free';
}
