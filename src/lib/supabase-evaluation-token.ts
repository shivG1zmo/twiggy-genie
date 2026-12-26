import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClientOptions } from "@supabase/supabase-js";
import WebSocket from "ws";
import type { EvaluationProfile } from "./evaluation-profile";

type SupabaseRealtimeTransport = NonNullable<
  NonNullable<SupabaseClientOptions<string>["realtime"]>["transport"]
>;

// ws implements the runtime interface, but its event typings differ from the browser WebSocket API.
const supabaseWebSocket = WebSocket as unknown as SupabaseRealtimeTransport;

function createApiKeyOnlyFetch(apiKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") === `Bearer ${apiKey}`) {
      headers.delete("Authorization");
    }
    return fetch(input, { ...init, headers });
  };
}

export async function createSupabaseEvaluationToken(
  profile: EvaluationProfile,
): Promise<string> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !publishableKey || !secretKey) {
    throw new Error("Supabase authentication is not configured.");
  }

  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    realtime: { transport: supabaseWebSocket },
    global: { fetch: createApiKeyOnlyFetch(secretKey) },
  });
  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    realtime: { transport: supabaseWebSocket },
    global: { fetch: createApiKeyOnlyFetch(publishableKey) },
  });
  let createdUserId: string | undefined;
  const email = `eval-${randomUUID()}@example.com`;
  const password = randomBytes(32).toString("base64url");

  try {
    const { data: userData, error: userError } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
    createdUserId = userData.user?.id;
    if (userError || !createdUserId) {
      throw new Error("Supabase user creation failed.");
    }

    const { error: profileError } = await adminClient
      .from("profiles")
      .insert({ id: createdUserId, ...profile });
    if (profileError) {
      throw new Error("Supabase profile creation failed.");
    }

    const { data: sessionData, error: signInError } =
      await userClient.auth.signInWithPassword({
        email,
        password,
      });

    if (signInError || !sessionData.session?.access_token) {
      throw new Error("Supabase user sign-in failed.");
    }

    return sessionData.session.access_token;
  } catch {
    if (createdUserId) {
      const { error: cleanupError } =
        await adminClient.auth.admin.deleteUser(createdUserId);
      if (cleanupError) {
        throw new Error("Supabase evaluation user cleanup failed.");
      }
    }
    throw new Error("Supabase evaluation token creation failed.");
  }
}
