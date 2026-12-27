import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  AccountInputValidationError,
  parseAccountProfile,
  type AccountProfile,
} from "./account-profile";

interface ProfileResult {
  data: unknown;
  error: { message: string } | null;
}

interface ProfileQuery extends PromiseLike<ProfileResult> {
  eq(column: string, value: string): ProfileQuery;
  maybeSingle(): Promise<ProfileResult>;
  select(columns?: string): ProfileQuery;
  single(): Promise<ProfileResult>;
  upsert(
    values: Record<string, unknown>,
    options: { onConflict: string },
  ): ProfileQuery;
}

interface ProfileClient {
  auth: {
    getUser(
      token: string,
    ): Promise<{
      data: { user: { id: string } | null };
      error: unknown;
    }>;
  };
  from(table: "profiles"): ProfileQuery;
}

interface ProfileHandlerOptions {
  clientFactory?: (
    url: string,
    publishableKey: string,
    accessToken: string,
  ) => ProfileClient;
}

const PROFILE_COLUMNS = "address, allergens, budget, city, diet";

function createDefaultClient(
  url: string,
  publishableKey: string,
  accessToken: string,
): ProfileClient {
  return createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  }) as unknown as ProfileClient;
}

function responseError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function bearerTokenFrom(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  return match?.[1] ?? null;
}

export function createProfileHandler(
  options: ProfileHandlerOptions = {},
): (request: Request) => Promise<Response> {
  const clientFactory = options.clientFactory ?? createDefaultClient;

  return async (request) => {
    const accessToken = bearerTokenFrom(request);
    if (!accessToken) {
      return responseError("A valid sign-in is required.", 401);
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if ((!supabaseUrl || !publishableKey) && !options.clientFactory) {
      return responseError("Profile service is not configured.", 503);
    }

    try {
      const client = clientFactory(
        supabaseUrl ?? "",
        publishableKey ?? "",
        accessToken,
      );
      const { data: authData, error: authError } =
        await client.auth.getUser(accessToken);
      const userId = authData?.user?.id;
      if (authError || !userId) {
        return responseError("A valid sign-in is required.", 401);
      }

      if (request.method === "GET") {
        const result = await client
          .from("profiles")
          .select(PROFILE_COLUMNS)
          .eq("id", userId)
          .maybeSingle();
        if (result.error) {
          return responseError("Profile could not be loaded.", 503);
        }
        if (result.data === null) {
          return Response.json({ profile: null });
        }

        return Response.json({ profile: parseAccountProfile(result.data) });
      }

      if (request.method !== "PUT") {
        return responseError("Method not allowed.", 405);
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return responseError("Invalid profile.", 400);
      }

      let profile: AccountProfile;
      try {
        profile = parseAccountProfile(body);
      } catch (error) {
        if (error instanceof AccountInputValidationError) {
          return responseError("Invalid profile.", 400);
        }
        throw error;
      }

      const result = await client
        .from("profiles")
        .upsert({ ...profile, id: userId }, { onConflict: "id" })
        .select(PROFILE_COLUMNS)
        .single();
      if (result.error) {
        return responseError("Profile could not be saved.", 503);
      }

      return Response.json({ profile: parseAccountProfile(result.data) });
    } catch {
      return responseError("Profile service is unavailable.", 503);
    }
  };
}
