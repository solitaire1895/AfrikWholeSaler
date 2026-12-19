import "server-only";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase client for PUBLIC catalog data (products, categories,
 * sub-categories) on the server.
 *
 * It sends no cookies, so it can be used inside `unstable_cache` and the
 * result can be shared by every visitor. It only ever sees what an anonymous
 * visitor sees (row-level security for the `anon` role), which also skips the
 * per-row staff checks a logged-in client pays for.
 */
export function createPublicClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
}
