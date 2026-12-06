import { createClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import type { Database } from "./external-types";
import { nativeSupabaseAuthStorage } from "./native-auth-storage";

// External Supabase project used by the payroll app.
// The publishable (anon) key is safe to ship in client code; access is guarded by RLS.
export const EXTERNAL_SUPABASE_URL = __PAYROLL_SUPABASE_URL__;
export const EXTERNAL_SUPABASE_ANON_KEY = __PAYROLL_SUPABASE_ANON_KEY__;

function create() {
  const native = Capacitor.isNativePlatform();
  return createClient<Database>(EXTERNAL_SUPABASE_URL, EXTERNAL_SUPABASE_ANON_KEY, {
    auth: {
      ...(native
        ? {
            storage: nativeSupabaseAuthStorage,
            flowType: "pkce" as const,
            detectSessionInUrl: false,
          }
        : {}),
      persistSession: true,
      autoRefreshToken: true,
      experimental: { passkey: true },
    },
  });
}

let _client: ReturnType<typeof create> | undefined;

export const db = new Proxy({} as ReturnType<typeof create>, {
  get(_t, prop, receiver) {
    if (!_client) _client = create();
    return Reflect.get(_client, prop, receiver);
  },
});

/** Untyped view of the same client, for tables added outside the generated types. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const dbAny = db as any;
