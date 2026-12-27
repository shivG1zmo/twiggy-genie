import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountInputValidationError,
  parseAccountProfile,
  parseLoginCredentials,
  parseSignupCredentials,
  type AccountProfile,
} from "../src/lib/account-profile";
import {
  createProfileHandler,
} from "../src/lib/profile-api";

const validProfile: AccountProfile = {
  address: "18 Sample Street, Bengaluru",
  allergens: ["peanut"],
  budget: 500,
  city: "Bengaluru",
  diet: "veg",
};

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

interface Query extends PromiseLike<QueryResult> {
  eq(column: string, value: string): Query;
  maybeSingle(): Promise<QueryResult>;
  select(columns?: string): Query;
  single(): Promise<QueryResult>;
  upsert(
    values: Record<string, unknown>,
    options: { onConflict: string },
  ): Query;
}

test("validates signup credentials and normalizes email", () => {
  assert.deepEqual(
    parseSignupCredentials({
      email: " Person@Example.com ",
      password: "safe-password",
      confirmPassword: "safe-password",
    }),
    {
      email: "person@example.com",
      password: "safe-password",
      confirmPassword: "safe-password",
    },
  );
  assert.deepEqual(
    parseLoginCredentials({
      email: " Person@Example.com ",
      password: "safe-password",
    }),
    { email: "person@example.com", password: "safe-password" },
  );
  for (const input of [
    { email: "not-an-email", password: "safe-password", confirmPassword: "safe-password" },
    { email: "person@example.com", password: "short", confirmPassword: "short" },
    { email: "person@example.com", password: "safe-password", confirmPassword: "different-password" },
  ]) {
    assert.throws(
      () => parseSignupCredentials(input),
      AccountInputValidationError,
    );
  }
});

test("validates required profile fields and supported diet/allergen values", () => {
  assert.deepEqual(
    parseAccountProfile({ ...validProfile, address: "  18 Sample Street  " }),
    { ...validProfile, address: "18 Sample Street" },
  );
  for (const profile of [
    { ...validProfile, address: " " },
    { ...validProfile, diet: "eggetarian" },
    { ...validProfile, allergens: ["unknown"] },
    { ...validProfile, allergens: ["peanut", "peanut"] },
    { ...validProfile, city: "Kolkata" },
    { ...validProfile, budget: -1 },
    { ...validProfile, budget: Number.NaN },
  ]) {
    assert.throws(() => parseAccountProfile(profile), AccountInputValidationError);
  }
});

test("profile routes read and write only the verified user's row", async () => {
  const profiles = new Map<string, AccountProfile>([
    ["user-a", validProfile],
    ["user-b", { ...validProfile, address: "Other user's address" }],
  ]);
  const filters: Array<[string, string]> = [];
  const writes: Array<Record<string, unknown>> = [];
  const handler = createProfileHandler({
    clientFactory: (_url, _key, accessToken) => ({
      auth: {
        async getUser(token) {
          const userId =
            token === "token-user-a"
              ? "user-a"
              : token === "token-user-b"
                ? "user-b"
                : null;
          return {
            data: { user: userId ? { id: userId } : null },
            error: userId ? null : new Error("Invalid token"),
          };
        },
      },
      from() {
        let userId = "";
        let values: Record<string, unknown> = {};
        const query: Query = {
          eq(column, value) {
            filters.push([column, value]);
            userId = value;
            return query;
          },
          maybeSingle: async () => ({
            data: profiles.get(userId) ?? null,
            error: null,
          }),
          select() {
            return query;
          },
          single: async () => ({
            data: profiles.get(String(values.id)) ?? null,
            error: null,
          }),
          upsert(nextValues) {
            values = nextValues;
            writes.push(nextValues);
            if (values.id !== (accessToken === "token-user-a" ? "user-a" : "user-b")) {
              return query;
            }
            profiles.set(String(values.id), {
              address: String(values.address),
              allergens: values.allergens as AccountProfile["allergens"],
              budget: Number(values.budget),
              city: values.city as AccountProfile["city"],
              diet: values.diet as AccountProfile["diet"],
            });
            return query;
          },
          then(onfulfilled, onrejected) {
            return Promise.resolve({ data: null, error: null }).then(
              onfulfilled,
              onrejected,
            );
          },
        };
        return query;
      },
    }),
  });

  const readResponse = await handler(
    new Request("http://localhost/api/profile", {
      headers: { authorization: "Bearer token-user-a" },
    }),
  );
  assert.equal(readResponse.status, 200);
  assert.deepEqual((await readResponse.json()).profile, validProfile);
  assert.deepEqual(filters, [["id", "user-a"]]);

  const forgedWrite = await handler(
    new Request("http://localhost/api/profile", {
      method: "PUT",
      headers: {
        authorization: "Bearer token-user-a",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...validProfile, id: "user-b" }),
    }),
  );
  assert.equal(forgedWrite.status, 400);
  assert.deepEqual(writes, []);
  assert.equal(profiles.get("user-b")?.address, "Other user's address");

  const writeResponse = await handler(
    new Request("http://localhost/api/profile", {
      method: "PUT",
      headers: {
        authorization: "Bearer token-user-a",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...validProfile, address: "Updated address" }),
    }),
  );
  assert.equal(writeResponse.status, 200);
  assert.deepEqual(writes[0], { ...validProfile, address: "Updated address", id: "user-a" });
  assert.equal(profiles.get("user-b")?.address, "Other user's address");

  const invalidTokenResponse = await handler(
    new Request("http://localhost/api/profile", {
      headers: { authorization: "Bearer invalid-token" },
    }),
  );
  assert.equal(invalidTokenResponse.status, 401);
});
