import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getDishById,
  getDishes,
  getRestaurantById,
} from "../src/lib/catalog";
import {
  CommerceAuthenticationError,
  CommerceValidationError,
  type CommerceOperations,
  type UserCart,
  type UserCartItem,
  type UserOrder,
} from "../src/lib/user-commerce";
import { createMcpRequestHandler } from "../src/lib/mcp-server";

interface JsonRpcResponse {
  result?: Record<string, unknown>;
  error?: Record<string, unknown>;
}

interface UserState {
  cart: UserCart | null;
  orders: UserOrder[];
  confirmation?: {
    id: string;
    snapshot: string;
    consumed: boolean;
  };
  addCount: number;
}

const dish = getDishes().find((candidate) => {
  const restaurant = getRestaurantById(candidate.restaurant_id);
  return (
    candidate.veg_type === "veg" &&
    candidate.allergens.length === 0 &&
    restaurant?.is_open
  );
});
assert.ok(dish);
const restaurant = getRestaurantById(dish.restaurant_id);
if (!restaurant) {
  throw new Error("MCP test fixture restaurant was not found.");
}
const restaurantId = restaurant.id;
const restaurantName = restaurant.name;

function createOperations(state: UserState, userId: string): CommerceOperations {
  function currentItems(): UserCartItem[] {
    return state.cart?.items ?? [];
  }

  return {
    async addToCart(dishId, quantity = 1) {
      const selectedDish = getDishById(dishId);
      assert.ok(selectedDish);
      state.addCount += 1;
      const items = currentItems();
      const existing = items.find((item) => item.dish_id === dishId);
      if (existing) {
        existing.quantity += quantity;
        existing.line_total = existing.quantity * existing.unit_price;
      } else {
        items.push({
          dish_id: selectedDish.id,
          name: selectedDish.name,
          quantity,
          unit_price: selectedDish.price,
          line_total: quantity * selectedDish.price,
        });
      }
      state.cart = {
        id: `cart-${userId}`,
        restaurant_id: restaurantId,
        restaurant_name: restaurantName,
        items,
        total: items.reduce((sum, item) => sum + item.line_total, 0),
      };
      return state.cart;
    },
    async cancelOrder(orderId) {
      const order = state.orders.find((candidate) => candidate.id === orderId);
      if (!order || !["placed", "confirmed"].includes(order.status)) {
        throw new CommerceValidationError("This order cannot be cancelled.");
      }
      order.status = "cancelled";
      return order;
    },
    async getCart() {
      return state.cart;
    },
    async getPreferences() {
      return { diet: "veg", allergens: [], city: "Bengaluru" };
    },
    async listOrders() {
      return state.orders;
    },
    async placeOrder(confirmationId) {
      const confirmation = state.confirmation;
      if (
        !confirmation ||
        confirmation.id !== confirmationId ||
        confirmation.consumed ||
        confirmation.snapshot !== JSON.stringify(state.cart)
      ) {
        throw new CommerceValidationError(
          "Confirmation ID is invalid, expired, already used, or the cart changed.",
        );
      }
      confirmation.consumed = true;
      const cart = state.cart;
      assert.ok(cart);
      const timestamp = new Date().toISOString();
      const order: UserOrder = {
        id: `order-${userId}-${state.orders.length + 1}`,
        restaurant_id: cart.restaurant_id,
        status: "placed",
        items: cart.items,
        total: cart.total,
        created_at: timestamp,
        updated_at: timestamp,
      };
      state.orders.push(order);
      state.cart = null;
      return order;
    },
    async previewOrder() {
      if (!state.cart || state.cart.items.length === 0) {
        throw new CommerceValidationError("Cannot preview an empty cart.");
      }
      const confirmationId = `confirmation-${userId}-12345678901234567890`;
      state.confirmation = {
        id: confirmationId,
        snapshot: JSON.stringify(state.cart),
        consumed: false,
      };
      return {
        confirmationId,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        restaurant_id: state.cart.restaurant_id,
        items: state.cart.items,
        total: state.cart.total,
      };
    },
    async setCartQuantity(dishId, quantity) {
      const item = currentItems().find((candidate) => candidate.dish_id === dishId);
      if (item && state.cart) {
        item.quantity = quantity;
        item.line_total = item.unit_price * quantity;
        state.cart.total = state.cart.items.reduce(
          (sum, cartItem) => sum + cartItem.line_total,
          0,
        );
      }
      return state.cart;
    },
  };
}

function setupHandler() {
  const states = new Map<string, UserState>();
  const tokens = new Map([
    ["token-user-a", "user-a"],
    ["token-user-b", "user-b"],
  ]);
  const handler = createMcpRequestHandler(async (token) => {
    const userId = tokens.get(token);
    if (!userId) {
      throw new CommerceAuthenticationError();
    }
    let state = states.get(userId);
    if (!state) {
      state = { cart: null, orders: [], addCount: 0 };
      states.set(userId, state);
    }
    return createOperations(state, userId);
  });
  return { handler, states };
}

async function request(
  handler: (request: Request) => Promise<Response>,
  token: string | undefined,
  body: Record<string, unknown>,
): Promise<{ response: Response; body: JsonRpcResponse }> {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-11-25",
  });
  if (token !== undefined) {
    headers.set("authorization", `Bearer ${token}`);
  }
  const response = await handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
  const responseText = await response.text();
  const responseBody = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? responseText
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice("data: ".length))
        .at(-1)
    : responseText;
  assert.ok(responseBody);
  return {
    response,
    body: JSON.parse(responseBody) as JsonRpcResponse,
  };
}

async function callTool(
  handler: (request: Request) => Promise<Response>,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<JsonRpcResponse> {
  const { body } = await request(handler, token, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return body;
}

function toolResult(body: JsonRpcResponse): Record<string, unknown> {
  assert.ok(body.result);
  const structured = body.result.structuredContent;
  if (typeof structured === "object" && structured !== null) {
    const value = structured as Record<string, unknown>;
    if (typeof value.result === "object" && value.result !== null) {
      return value.result as Record<string, unknown>;
    }
    return value;
  }
  const content = body.result.content;
  assert.ok(Array.isArray(content));
  const text = content.find(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      "text" in item &&
      typeof item.text === "string",
  );
  assert.ok(text && typeof text === "object" && "text" in text);
  return JSON.parse(text.text as string) as Record<string, unknown>;
}

test("requires a bearer token and rejects invalid Supabase tokens", async () => {
  const { handler } = setupHandler();
  for (const authorization of [undefined, "Basic token-user-a"]) {
    const headers = new Headers({ "content-type": "application/json" });
    if (authorization) {
      headers.set("authorization", authorization);
    }
    const response = await handler(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate") ?? "", /Bearer/);
  }

  const { response } = await request(
    handler,
    "not-a-valid-token",
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
  );
  assert.equal(response.status, 401);
});

test("publishes exactly the typed Twiggy tools without user ID inputs", async () => {
  const { handler, states } = setupHandler();
  const { response, body } = await request(handler, "token-user-a", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
  });
  assert.equal(response.status, 200);
  assert.ok(body.result);
  const tools = body.result.tools as Array<{
    name: string;
    inputSchema: {
      properties?: Record<string, unknown>;
      required?: unknown;
    };
    outputSchema?: Record<string, unknown>;
  }>;
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    [
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "set_cart_quantity",
      "track_order",
      "view_cart",
    ],
  );
  for (const tool of tools) {
    const properties = tool.inputSchema.properties ?? {};
    assert.equal(Object.hasOwn(properties, "user_id"), false);
    assert.equal(Object.hasOwn(properties, "userId"), false);
    assert.ok(tool.outputSchema);
  }
  const search = tools.find((tool) => tool.name === "search_restaurants");
  assert.ok(search);
  assert.equal(
    (search.inputSchema.properties?.spice_level as { type?: string })?.type,
    "integer",
  );
  const placeOrder = tools.find((tool) => tool.name === "place_order");
  assert.ok(placeOrder);
  assert.ok(Array.isArray(placeOrder.inputSchema.required));
  assert.ok(
    (placeOrder.inputSchema.required as string[]).includes("confirmationId"),
  );

  const invalidCall = await callTool(handler, "token-user-a", "add_to_cart", {
    dish_id: dish.id,
    user_id: "user-b",
  });
  assert.equal(invalidCall.result?.isError, true);
  assert.equal(states.get("user-a")?.addCount, 0);
});

test("returns schema-validated restaurant search and menu data", async () => {
  const { handler } = setupHandler();
  const search = toolResult(
    await callTool(handler, "token-user-a", "search_restaurants", {
      city: restaurant.city,
      diet: "veg",
    }),
  );
  assert.ok(Array.isArray(search.restaurants));
  assert.equal(
    (search.estimate as Record<string, unknown>).travel_speed_kmh,
    15,
  );

  const menu = toolResult(
    await callTool(handler, "token-user-a", "get_menu", {
      restaurant_id: restaurantId,
    }),
  );
  assert.equal(
    (menu.restaurant as Record<string, unknown>).id,
    restaurantId,
  );
  assert.ok(Array.isArray(menu.dishes));
});

test("keeps carts isolated and rejects another user's confirmation", async () => {
  const { handler, states } = setupHandler();
  await callTool(handler, "token-user-a", "add_to_cart", {
    dish_id: dish.id,
  });
  const previewBody = await callTool(
    handler,
    "token-user-a",
    "preview_order",
  );
  const preview = toolResult(previewBody);
  const confirmationId = preview.confirmationId;
  assert.equal(typeof confirmationId, "string");

  const cartBody = await callTool(handler, "token-user-b", "view_cart");
  assert.equal(toolResult(cartBody).cart, null);
  const crossUserPlace = await callTool(handler, "token-user-b", "place_order", {
    confirmationId: confirmationId as string,
  });
  assert.equal(crossUserPlace.result?.isError, true);
  assert.equal(states.get("user-b")?.orders.length, 0);

  const ownerOrder = toolResult(
    await callTool(handler, "token-user-a", "place_order", {
      confirmationId: confirmationId as string,
    }),
  ).order as UserOrder;
  const otherUsersOrder = await callTool(
    handler,
    "token-user-b",
    "track_order",
    { order_id: ownerOrder.id },
  );
  assert.equal(otherUsersOrder.result?.isError, true);
});

test("places only the exact previewed order and consumes its confirmation", async () => {
  const { handler, states } = setupHandler();
  await callTool(handler, "token-user-a", "add_to_cart", {
    dish_id: dish.id,
  });
  const preview = toolResult(
    await callTool(handler, "token-user-a", "preview_order"),
  );
  const confirmationId = preview.confirmationId as string;
  const placed = toolResult(
    await callTool(handler, "token-user-a", "place_order", {
      confirmationId,
    }),
  );
  assert.equal(
    (placed.order as Record<string, unknown>).status,
    "placed",
  );
  assert.equal(states.get("user-a")?.orders.length, 1);

  const reused = await callTool(handler, "token-user-a", "place_order", {
    confirmationId,
  });
  assert.equal(reused.result?.isError, true);
});

test("fails placement when the cart changes after preview", async () => {
  const { handler } = setupHandler();
  await callTool(handler, "token-user-a", "add_to_cart", {
    dish_id: dish.id,
  });
  const preview = toolResult(
    await callTool(handler, "token-user-a", "preview_order"),
  );
  await callTool(handler, "token-user-a", "add_to_cart", {
    dish_id: dish.id,
  });
  const changedCart = await callTool(handler, "token-user-a", "place_order", {
    confirmationId: preview.confirmationId as string,
  });
  assert.equal(changedCart.result?.isError, true);
});
