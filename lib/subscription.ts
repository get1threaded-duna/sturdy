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
 * Why a page can't show builder data. Pages need to tell these apart: sending a
 * signed-in user to /login is an infinite bounce — they sign in, land back on
 * the sign-in page, and nothing they do from there can ever fix it.
 */
export type BuilderContext =
  | { state: 'signed_out' }
  | { state: 'no_builder'; email: string | null }
  // email travels with the ready state too: with several logins pointing at
  // different businesses, "which account am I in?" is the first question an
  // unexpectedly empty inbox raises.
  | { state: 'ready'; builder: CurrentBuilder; email: string | null };

/**
 * Resolve the signed-in user to their builder row via profiles.builder_id.
 * Reads honour RLS (builders_select_own).
 *
 * maybeSingle() throughout: a missing row is an expected state to report, not a
 * query error to swallow.
 */
export async function getBuilderContext(): Promise<BuilderContext> {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { state: 'signed_out' };

  const { data: profile } = await supabase
    .from('profiles')
    .select('builder_id')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile?.builder_id) return { state: 'no_builder', email: user.email ?? null };

  const { data: builder } = await supabase
    .from('builders')
    .select('id, plan, subscription_status, stripe_customer_id, business_name, slug')
    .eq('id', profile.builder_id)
    .maybeSingle();
  if (!builder) return { state: 'no_builder', email: user.email ?? null };

  return { state: 'ready', builder: builder as CurrentBuilder, email: user.email ?? null };
}

/**
 * The signed-in user's builder row, or null when there is no session OR the
 * login isn't linked to a business. Callers that need to tell those apart —
 * anything that would otherwise redirect to /login — should use
 * getBuilderContext() instead.
 */
export async function getCurrentBuilder(): Promise<CurrentBuilder | null> {
  const context = await getBuilderContext();
  return context.state === 'ready' ? context.builder : null;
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
