import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EvaluationProfileValidationError,
  parseEvaluationProfile,
} from "../src/lib/evaluation-profile";
import { createEvaluationTokenPost } from "../src/lib/evaluation-token";
import { createSupabaseEvaluationToken } from "../src/lib/supabase-evaluation-token";

const validProfile = {
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  budget: 500,
};

test("accepts a profile matching the evaluation request shape", () => {
  assert.deepEqual(parseEvaluationProfile(validProfile), validProfile);
});

test("rejects unsupported profile values and unexpected fields", () => {
  for (const profile of [
    { ...validProfile, diet: "vegan" },
    { ...validProfile, allergens: ["unknown"] },
    { ...validProfile, city: "Kolkata" },
    { ...validProfile, budget: -1 },
    { ...validProfile, extra: true },
  ]) {
    assert.throws(
      () => parseEvaluationProfile(profile),
      EvaluationProfileValidationError,
    );
  }
});

test("returns only the access token for a valid profile", async () => {
  const accessToken = "user-access-token";
  let receivedProfile: unknown;
  const post = createEvaluationTokenPost(async (profile) => {
    receivedProfile = profile;
    return accessToken;
  });

  const response = await post(
    new Request("http://localhost/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validProfile),
    }),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { token: accessToken });
  assert.deepEqual(receivedProfile, validProfile);
});

test("rejects invalid profiles without creating a user", async () => {
  let createCount = 0;
  const post = createEvaluationTokenPost(async () => {
    createCount += 1;
    return "unused";
  });

  const response = await post(
    new Request("http://localhost/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...validProfile, budget: -1 }),
    }),
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Invalid profile." });
  assert.equal(createCount, 0);
});

test("does not expose Supabase errors in failure responses", async () => {
  const post = createEvaluationTokenPost(async () => {
    throw new Error("private-supabase-error");
  });

  const response = await post(
    new Request("http://localhost/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validProfile),
    }),
  );
  const body = await response.text();

  assert.equal(response.status, 503);
  assert.equal(body.includes("private-supabase-error"), false);
  assert.deepEqual(JSON.parse(body), {
    error: "Unable to create evaluation token.",
  });
});

test("provisions and signs in a fresh user using only API-key headers", async () => {
  const environmentNames = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SECRET_KEY",
  ] as const;
  const originalEnvironment = Object.fromEntries(
    environmentNames.map((name) => [name, process.env[name]]),
  );
  const originalFetch = globalThis.fetch;
  const publishableKey = "sb_publishable_test";
  const secretKey = "sb_secret_test";
  const userId = "8d0a3f12-6255-4f36-a1ed-27c4de5a0f21";
  const observedRequests: string[] = [];
  let credentials: { email: string; password: string } | undefined;

  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://project.example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = publishableKey;
  process.env.SUPABASE_SECRET_KEY = secretKey;
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    const headers = new Headers(init?.headers);
    const apiKey = headers.get("apikey");
    assert.equal(headers.has("Authorization"), false);

    if (url.pathname.endsWith("/auth/v1/admin/users")) {
      assert.equal(apiKey, secretKey);
      const requestBody = JSON.parse(String(init?.body));
      assert.equal(requestBody.email_confirm, true);
      assert.match(requestBody.email, /^eval-[0-9a-f-]+@example\.com$/);
      assert.equal(typeof requestBody.password, "string");
      assert.ok(requestBody.password.length >= 8);
      credentials = {
        email: requestBody.email,
        password: requestBody.password,
      };
      const user = { id: userId };
      observedRequests.push("create-user");
      return Response.json(user);
    }

    if (url.pathname.endsWith("/rest/v1/profiles")) {
      assert.equal(apiKey, secretKey);
      assert.deepEqual(JSON.parse(String(init?.body)), {
        id: userId,
        ...validProfile,
      });
      observedRequests.push("create-profile");
      return new Response(null, { status: 201 });
    }

    if (url.pathname.endsWith("/auth/v1/token")) {
      assert.equal(apiKey, publishableKey);
      assert.deepEqual(JSON.parse(String(init?.body)), {
        email: credentials?.email,
        password: credentials?.password,
        gotrue_meta_security: {},
      });
      observedRequests.push("sign-in");
      return Response.json({
        access_token: "mock-user-access-token",
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "mock-refresh-token",
        user: { id: userId },
      });
    }

    throw new Error("Unexpected Supabase request.");
  };

  try {
    const token = await createSupabaseEvaluationToken(
      parseEvaluationProfile(validProfile),
    );
    assert.equal(token, "mock-user-access-token");
    assert.deepEqual(observedRequests, [
      "create-user",
      "create-profile",
      "sign-in",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of environmentNames) {
      const value = originalEnvironment[name];
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
});
