import assert from "node:assert/strict";
import { test } from "node:test";
import { getDishes, getRestaurants } from "../src/lib/catalog";
import { createCartDeleteHandler } from "../src/lib/cart-api";
import {
  createUserCommerceOperations,
  CommerceValidationError,
} from "../src/lib/user-commerce";

interface MockError {
  code?: string;
  message: string;
}

interface MockResult {
  data: unknown;
  error: MockError | null;
}

interface MockQuery extends PromiseLike<MockResult> {
  delete(): MockQuery;
  eq(column: string, value: string | number): MockQuery;
  insert(values: Record<string, unknown>): MockQuery;
  maybeSingle(): Promise<MockResult>;
  single(): Promise<MockResult>;
  select(columns?: string): MockQuery;
  update(values: Record<string, unknown>): MockQuery;
  upsert(
    values: Record<string, unknown>,
    options?: { onConflict?: string },
  ): MockQuery;
}

interface MockOrder {
  id: string;
  user_id: string;
  cart_id: string;
  restaurant_id: string;
  status: string;
  items: unknown[];
  total: number;
  created_at: string;
  updated_at: string;
}

class MockSupabase {
  readonly profiles = new Map<
    string,
    { diet: string; allergens: string[]; city: string; budget?: number }
  >();
  readonly carts = new Map<
    string,
    { id: string; user_id: string; restaurant_id: string }
  >();
  readonly cartItems = new Map<
    string,
    Array<{ dish_id: string; quantity: number }>
  >();
  readonly confirmations = new Map<
    string,
    {
      user_id: string;
      cart_id: string;
      cart_snapshot: unknown;
      order_items: unknown[];
      total: number;
      expires_at: string;
      consumed: boolean;
    }
  >();
  readonly orders: MockOrder[] = [];
  readonly userFilters: string[] = [];
  now = new Date("2026-12-27T00:00:00.000Z");
  private sequence = 0;

  getClient(userId: string) {
    return {
      auth: {
        getUser: async (token: string) => ({
          data: {
            user: token === `token-${userId}` ? { id: userId } : null,
          },
          error: token === `token-${userId}` ? null : { message: "bad token" },
        }),
      },
      from: (table: string) =>
        this.query(table, (userId) => this.userFilters.push(userId)),
      rpc: (name: string, args: Record<string, unknown>) =>
        this.callRpc(name, args, userId),
    };
  }

  private query(
    table: string,
    onUserFilter: (userId: string) => void,
  ): MockQuery {
    let action: "select" | "insert" | "upsert" | "update" | "delete" =
      "select";
    let values: Record<string, unknown> = {};
    const filters: Array<[string, string | number]> = [];
    let single = false;

    const run = (): MockResult => {
      const matches = (row: Record<string, unknown>) =>
        filters.every(([column, value]) => row[column] === value);
      let result: unknown;
      if (table === "profiles") {
        const row = [...this.profiles.entries()].find(([id]) =>
          filters.some(([column, value]) => column === "id" && value === id),
        );
        result = row?.[1] ?? null;
      } else if (table === "carts") {
        const rows = [...this.carts.values()].filter((row) =>
          matches(row as unknown as Record<string, unknown>),
        );
        if (action === "insert") {
          const row = {
            id: `cart-${++this.sequence}`,
            ...(values as { user_id: string; restaurant_id: string }),
          };
          this.carts.set(row.user_id, row);
          result = row;
        } else if (action === "update") {
          const row = rows[0];
          if (row) {
            Object.assign(row, values);
          }
          result = row ?? null;
        } else {
          result = rows;
        }
      } else if (table === "cart_items") {
        const cartIdFilter = filters.find(([column]) => column === "cart_id");
        const cartId = String(
          cartIdFilter?.[1] ?? values.cart_id ?? "",
        );
        const rows = this.cartItems.get(cartId) ?? [];
        if (action === "upsert") {
          const next = values as { dish_id: string; quantity: number };
          const existingIndex = rows.findIndex(
            (item) => item.dish_id === next.dish_id,
          );
          if (existingIndex < 0) {
            rows.push({ ...next });
          } else {
            rows[existingIndex] = { ...next };
          }
          this.cartItems.set(cartId, rows);
          result = null;
        } else if (action === "delete") {
          const dishFilter = filters.find(([column]) => column === "dish_id");
          this.cartItems.set(
            cartId,
            rows.filter((item) => item.dish_id !== dishFilter?.[1]),
          );
          result = null;
        } else {
          result = rows;
        }
      } else if (table === "orders") {
        result = this.orders.filter((order) =>
          matches(order as unknown as Record<string, unknown>),
        );
      } else {
        throw new Error(`Unexpected mock table: ${table}`);
      }

      if (single) {
        if (Array.isArray(result)) {
          result = result[0] ?? null;
        }
      }
      return { data: result, error: null };
    };

    const builder: MockQuery = {
      delete() {
        action = "delete";
        return builder;
      },
      eq(column, value) {
        if (column === "user_id") {
          onUserFilter(String(value));
        }
        filters.push([column, value]);
        return builder;
      },
      insert(nextValues) {
        action = "insert";
        values = nextValues;
        return builder;
      },
      maybeSingle: async () => {
        single = true;
        return run();
      },
      single: async () => {
        single = true;
        return run();
      },
      select() {
        return builder;
      },
      update(nextValues) {
        action = "update";
        values = nextValues;
        return builder;
      },
      upsert(nextValues) {
        action = "upsert";
        values = nextValues;
        return builder;
      },
      then(onfulfilled, onrejected) {
        return Promise.resolve(run()).then(onfulfilled, onrejected);
      },
    };
    return builder;
  }

  private callRpc(
    name: string,
    args: Record<string, unknown>,
    userId: string,
  ): Promise<MockResult> {
    if (args.p_user_id !== userId) {
      return Promise.resolve({
        data: null,
        error: { code: "42501", message: "user scope mismatch" },
      });
    }
    if (name === "simulate_user_order_progress") {
      const transitions = [
        { afterSeconds: 5, from: "placed", to: "accepted" },
        { afterSeconds: 15, from: "accepted", to: "preparing" },
        {
          afterSeconds: 45,
          from: "preparing",
          to: "out_for_delivery",
        },
        {
          afterSeconds: 75,
          from: "out_for_delivery",
          to: "delivered",
        },
      ];
      for (const order of this.orders) {
        if (order.user_id !== userId) {
          continue;
        }
        const elapsedSeconds =
          (this.now.getTime() - new Date(order.created_at).getTime()) / 1000;
        for (const transition of transitions) {
          if (
            order.status === transition.from &&
            elapsedSeconds >= transition.afterSeconds
          ) {
            order.status = transition.to;
            order.updated_at = this.now.toISOString();
          }
        }
      }
      return Promise.resolve({ data: null, error: null });
    }
    if (name === "issue_order_confirmation") {
      const cartId = String(args.p_cart_id);
      const cart = [...this.carts.values()].find((row) => row.id === cartId);
      const items = this.cartItems.get(cartId) ?? [];
      const snapshot = {
        restaurant_id: cart?.restaurant_id,
        items: [...items]
          .map(({ dish_id, quantity }) => ({ dish_id, quantity }))
          .sort((left, right) => left.dish_id.localeCompare(right.dish_id)),
      };
      if (
        !cart ||
        cart.user_id !== userId ||
        JSON.stringify(snapshot) !== JSON.stringify(args.p_cart_snapshot)
      ) {
        return Promise.resolve({
          data: null,
          error: { code: "P0001", message: "cart changed" },
        });
      }
      const expiresAt = new Date(
        this.now.getTime() + 5 * 60 * 1000,
      ).toISOString();
      this.confirmations.set(String(args.p_token_hash), {
        user_id: userId,
        cart_id: cartId,
        cart_snapshot: snapshot,
        order_items: args.p_order_items as unknown[],
        total: Number(args.p_total),
        expires_at: expiresAt,
        consumed: false,
      });
      return Promise.resolve({
        data: { expires_at: expiresAt },
        error: null,
      });
    }

    if (name === "place_confirmed_order") {
      const confirmation = this.confirmations.get(String(args.p_token_hash));
      const cart = [...this.carts.values()].find(
        (row) => row.id === confirmation?.cart_id,
      );
      const snapshot = cart
        ? {
            restaurant_id: cart.restaurant_id,
            items: [...(this.cartItems.get(cart.id) ?? [])]
              .map(({ dish_id, quantity }) => ({ dish_id, quantity }))
              .sort((left, right) => left.dish_id.localeCompare(right.dish_id)),
          }
        : null;
      if (
        !confirmation ||
        confirmation.user_id !== userId ||
        confirmation.consumed ||
        new Date(confirmation.expires_at) <= this.now ||
        JSON.stringify(snapshot) !== JSON.stringify(confirmation.cart_snapshot)
      ) {
        return Promise.resolve({
          data: null,
          error: { code: "P0001", message: "invalid confirmation" },
        });
      }
      confirmation.consumed = true;
      const order: MockOrder = {
        id: `order-${++this.sequence}`,
        user_id: userId,
        cart_id: confirmation.cart_id,
        restaurant_id: cart?.restaurant_id ?? "",
        status: "placed",
        items: confirmation.order_items,
        total: confirmation.total,
        created_at: this.now.toISOString(),
        updated_at: this.now.toISOString(),
      };
      this.orders.push(order);
      this.cartItems.set(confirmation.cart_id, []);
      return Promise.resolve({ data: order, error: null });
    }

    if (name === "cancel_user_order") {
      const order = this.orders.find(
        (candidate) =>
          candidate.id === args.p_order_id && candidate.user_id === userId,
      );
      if (!order || !["placed", "accepted"].includes(order.status)) {
        return Promise.resolve({
          data: null,
          error: { code: "P0001", message: "invalid transition" },
        });
      }
      order.status = "cancelled";
      order.updated_at = this.now.toISOString();
      return Promise.resolve({ data: order, error: null });
    }

    throw new Error(`Unexpected mock RPC: ${name}`);
  }
}

async function makeOperations(
  database: MockSupabase,
  userId: string,
  confirmationId = "confirmation-id-with-enough-randomness",
) {
  return createUserCommerceOperations(`token-${userId}`, {
    clientFactory: () => database.getClient(userId),
    adminClientFactory: () => database.getClient(userId),
    confirmationId: () => confirmationId,
  });
}

test("cart reads and order tracking are isolated to the verified user", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 240,
  });
  database.profiles.set("user-b", { diet: "veg", allergens: [], city: "Delhi" });
  const dish = getDishes().find(
    (item) => item.veg_type === "veg" && item.allergens.length === 0,
  );
  assert.ok(dish);

  const userA = await makeOperations(database, "user-a");
  assert.deepEqual(await userA.getPreferences(), {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 240,
  });
  const addedCart = await userA.addToCart(dish.id, 2);
  assert.equal(addedCart.items[0]?.quantity, 2);
  const changedCart = await userA.setCartQuantity(dish.id, 3);
  assert.equal(changedCart?.items[0]?.quantity, 3);
  const userB = await makeOperations(database, "user-b");

  assert.equal(await userB.getCart(), null);
  assert.deepEqual(await userB.listOrders(), []);
  assert.deepEqual(database.userFilters, [
    "user-a",
    "user-a",
    "user-b",
    "user-b",
  ]);
});

test("cart removal updates the total for the authenticated user's cart only", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  database.profiles.set("user-b", { diet: "veg", allergens: [], city: "Delhi" });
  const dish = getDishes().find(
    (item) =>
      item.veg_type === "veg" &&
      item.allergens.length === 0 &&
      getRestaurants().some(
        (restaurant) =>
          restaurant.id === item.restaurant_id && restaurant.is_open,
      ),
  );
  assert.ok(dish);

  const userA = await makeOperations(database, "user-a");
  const addedCart = await userA.addToCart(dish.id, 2);
  assert.equal(addedCart.total, dish.price * 2);

  const handler = createCartDeleteHandler((token) =>
    createUserCommerceOperations(token, {
      clientFactory: () => database.getClient("user-a"),
      adminClientFactory: () => database.getClient("user-a"),
    }),
  );
  const response = await handler(
    new Request("http://localhost/api/cart", {
      method: "DELETE",
      headers: {
        authorization: "Bearer token-user-a",
        "content-type": "application/json",
      },
      body: JSON.stringify({ dish_id: dish.id }),
    }),
  );

  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    cart: { items: unknown[]; total: number } | null;
  };
  assert.deepEqual(result.cart?.items, []);
  assert.equal(result.cart?.total, 0);
  assert.equal(await (await makeOperations(database, "user-b")).getCart(), null);
  assert.equal(database.orders.length, 0);
});

test("rejects invalid bearer tokens before any cart access", async () => {
  const database = new MockSupabase();
  await assert.rejects(
    createUserCommerceOperations("invalid-token", {
      clientFactory: () => database.getClient("user-a"),
      adminClientFactory: () => database.getClient("user-a"),
    }),
    /valid Supabase bearer token/,
  );
  assert.deepEqual(database.userFilters, []);
});

test("rejects dishes that violate diet or allergen restrictions", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", {
    diet: "veg",
    allergens: ["peanut"],
    city: "Pune",
  });
  const nonVegetarian = getDishes().find(
    (item) => item.veg_type === "nonveg",
  );
  const peanutDish = getDishes().find(
    (item) =>
      item.veg_type === "veg" && item.allergens.includes("peanut"),
  );
  assert.ok(nonVegetarian);
  assert.ok(peanutDish);
  const operations = await makeOperations(database, "user-a");

  await assert.rejects(
    operations.addToCart(nonVegetarian.id),
    CommerceValidationError,
  );
  await assert.rejects(
    operations.addToCart(peanutDish.id),
    CommerceValidationError,
  );
});

test("a confirmation cannot be used by a different verified user", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  database.profiles.set("user-b", { diet: "veg", allergens: [], city: "Delhi" });
  const dish = getDishes().find(
    (item) =>
      item.veg_type === "veg" &&
      item.allergens.length === 0 &&
      getRestaurants().some(
        (restaurant) =>
          restaurant.id === item.restaurant_id && restaurant.is_open,
      ),
  );
  assert.ok(dish);
  const userA = await makeOperations(database, "user-a");
  const userB = await makeOperations(database, "user-b");
  await userA.addToCart(dish.id);
  const preview = await userA.previewOrder();
  await userB.addToCart(dish.id);

  await assert.rejects(
    userB.placeOrder(preview.confirmationId),
    CommerceValidationError,
  );
  assert.equal(database.orders.length, 0);
});

test("rejects closed restaurants and invalid quantities", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  const closedRestaurant = getRestaurants().find(
    (restaurant) => !restaurant.is_open,
  );
  assert.ok(closedRestaurant);
  const closedDish = getDishes().find(
    (dish) => dish.restaurant_id === closedRestaurant.id,
  );
  const openDish = getDishes().find((dish) => {
    const restaurant = getRestaurants().find(
      (candidate) => candidate.id === dish.restaurant_id,
    );
    return restaurant?.is_open && dish.veg_type === "veg";
  });
  assert.ok(closedDish);
  assert.ok(openDish);
  const operations = await makeOperations(database, "user-a");

  await assert.rejects(
    operations.addToCart(closedDish.id),
    CommerceValidationError,
  );
  await assert.rejects(
    operations.addToCart(openDish.id, 0),
    CommerceValidationError,
  );
  await assert.rejects(
    operations.setCartQuantity(openDish.id, 1.5),
    CommerceValidationError,
  );
});

test("confirmation expires and cannot be reused after placing an order", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  const dish = getDishes().find(
    (item) =>
      item.veg_type === "veg" &&
      item.allergens.length === 0 &&
      getRestaurants().some(
        (restaurant) =>
          restaurant.id === item.restaurant_id && restaurant.is_open,
      ),
  );
  assert.ok(dish);
  const operations = await makeOperations(database, "user-a");
  await operations.addToCart(dish.id);
  const expiredPreview = await operations.previewOrder();
  database.now = new Date(expiredPreview.expiresAt);
  await assert.rejects(
    operations.placeOrder(expiredPreview.confirmationId),
    /invalid, expired, already used/,
  );

  database.now = new Date("2026-12-27T00:00:00.000Z");
  const freshPreview = await operations.previewOrder();
  const order = await operations.placeOrder(freshPreview.confirmationId);
  assert.equal(order.status, "placed");
  await assert.rejects(
    operations.placeOrder(freshPreview.confirmationId),
    CommerceValidationError,
  );
});

test("simulates orders through every required delivery state", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  const dish = getDishes().find(
    (item) =>
      item.veg_type === "veg" &&
      item.allergens.length === 0 &&
      getRestaurants().some(
        (restaurant) =>
          restaurant.id === item.restaurant_id && restaurant.is_open,
      ),
  );
  assert.ok(dish);
  const operations = await makeOperations(database, "user-a");
  await operations.addToCart(dish.id);
  const preview = await operations.previewOrder();
  const order = await operations.placeOrder(preview.confirmationId);

  for (const [elapsedSeconds, expectedStatus] of [
    [0, "placed"],
    [5, "accepted"],
    [15, "preparing"],
    [45, "out_for_delivery"],
    [75, "delivered"],
  ] as const) {
    database.now = new Date(
      new Date(order.created_at).getTime() + elapsedSeconds * 1000,
    );
    const trackedOrder = (await operations.listOrders())[0];
    assert.equal(trackedOrder?.status, expectedStatus);
  }
});

test("cancels only orders in cancellable states", async () => {
  const database = new MockSupabase();
  database.profiles.set("user-a", { diet: "veg", allergens: [], city: "Pune" });
  const dish = getDishes().find(
    (item) =>
      item.veg_type === "veg" &&
      item.allergens.length === 0 &&
      getRestaurants().some(
        (restaurant) =>
          restaurant.id === item.restaurant_id && restaurant.is_open,
      ),
  );
  assert.ok(dish);
  const operations = await makeOperations(database, "user-a");
  await operations.addToCart(dish.id);
  const preview = await operations.previewOrder();
  const order = await operations.placeOrder(preview.confirmationId);

  assert.equal((await operations.cancelOrder(order.id)).status, "cancelled");
  await assert.rejects(
    operations.cancelOrder(order.id),
    /cannot be cancelled/,
  );
  const preparingOrder = database.orders[0];
  assert.ok(preparingOrder);
  preparingOrder.status = "preparing";
  await assert.rejects(
    operations.cancelOrder(preparingOrder.id),
    /cannot be cancelled/,
  );
});
