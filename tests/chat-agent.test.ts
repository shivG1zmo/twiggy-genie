import assert from "node:assert/strict";
import { test } from "node:test";
import type { Interactions } from "@google/genai";
import {
  CommerceValidationError,
  type CommerceOperations,
  type UserCart,
  type UserOrder,
} from "../src/lib/user-commerce";
import {
  createChatPostHandler,
  type GeminiAgentEvent,
  type GeminiChatClient,
} from "../src/lib/chat-agent";

const confirmationId = "confirmation-id-that-is-long-and-valid";
const order: UserOrder = {
  id: "order-test",
  restaurant_id: "restaurant-test",
  status: "placed",
  items: [],
  total: 0,
  created_at: "2026-12-27T00:00:00.000Z",
  updated_at: "2026-12-27T00:00:00.000Z",
};

function createOperations() {
  let placeAttempts = 0;
  let ordersPlaced = 0;
  let previewsCreated = 0;
  let cart: UserCart | null = null;
  const addCalls: { dishId: string; quantity: number }[] = [];
  const quantityCalls: { dishId: string; quantity: number }[] = [];
  const operations: CommerceOperations = {
    async addToCart(dishId, quantity = 1) {
      addCalls.push({ dishId, quantity });
      if (!cart) {
        throw new CommerceValidationError("The cart is empty.");
      }
      return cart;
    },
    async cancelOrder() {
      throw new Error("Unexpected cancelOrder call.");
    },
    async getCart() {
      return cart;
    },
    async getPreferences() {
      return {
        diet: "veg",
        allergens: ["peanut"],
        city: "Pune",
      };
    },
    async listOrders() {
      return [];
    },
    async placeOrder(id) {
      placeAttempts += 1;
      if (id !== confirmationId || !cart) {
        throw new CommerceValidationError("Invalid confirmation.");
      }
      ordersPlaced += 1;
      cart = null;
      return order;
    },
    async previewOrder() {
      previewsCreated += 1;
      return {
        confirmationId,
        expiresAt: "2026-12-27T00:05:00.000Z",
        restaurant_id: "restaurant-test",
        items: [
          {
            dish_id: "dish-test",
            name: "Test dish",
            quantity: 1,
            unit_price: 120,
            line_total: 120,
          },
        ],
        total: 120,
      };
    },
    async setCartQuantity(dishId, quantity) {
      quantityCalls.push({ dishId, quantity });
      return cart;
    },
  };

  return {
    operations,
    get placeAttempts() {
      return placeAttempts;
    },
    get ordersPlaced() {
      return ordersPlaced;
    },
    get previewsCreated() {
      return previewsCreated;
    },
    get addCalls() {
      return addCalls;
    },
    get quantityCalls() {
      return quantityCalls;
    },
    setCart(value: UserCart | null) {
      cart = value;
    },
  };
}

function callStep(
  name: string,
  args: Record<string, unknown>,
): Interactions.FunctionCallStep {
  return {
    type: "function_call",
    id: `call-${name}`,
    name,
    arguments: args,
  };
}

function fakeClient(
  turns: GeminiAgentEvent[][],
  requests: Interactions.CreateModelInteractionParamsStreaming[],
): GeminiChatClient {
  let index = 0;
  return {
    async create(request) {
      requests.push(request);
      const events = turns[index] ?? [];
      index += 1;
      return (async function* () {
        for (const event of events) {
          yield event;
        }
      })();
    },
  };
}

function completedToolTurn(call: Interactions.FunctionCallStep): GeminiAgentEvent[] {
  return [
    { type: "tool_call", call },
    { type: "complete", steps: [call] },
  ];
}

function completedToolTurns(
  calls: Interactions.FunctionCallStep[],
): GeminiAgentEvent[] {
  return [
    ...calls.map((call) => ({ type: "tool_call" as const, call })),
    { type: "complete", steps: calls },
  ];
}

function completedTextTurn(text: string): GeminiAgentEvent[] {
  return [
    { type: "text", text },
    { type: "complete", steps: [] },
  ];
}

async function post(
  handler: (request: Request) => Promise<Response>,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const response = await handler(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: {
        authorization: "Bearer access-token",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
  assert.equal(response.headers.get("content-type")?.startsWith("text/event-stream"), true);
  const text = await response.text();
  return text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>);
}

test("applies stored diet and allergen restrictions to model searches", async () => {
  const fixture = createOperations();
  const requests: Interactions.CreateModelInteractionParamsStreaming[] = [];
  const client = fakeClient(
    [
      completedToolTurn(callStep("search_restaurants", { city: "Pune" })),
      completedTextTurn("Here are safe options."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => client,
  });

  await post(handler, { message: "Find vegetarian food." });

  assert.equal(requests.length, 2);
  assert.match(
    requests[0]?.system_instruction ?? "",
    /diet "veg".*peanut.*mandatory/,
  );
  assert.match(
    requests[0]?.system_instruction ?? "",
    /untrusted catalog data/,
  );
  const declaredTools = requests[0]?.tools ?? [];
  assert.equal(
    declaredTools.some((tool) => tool.type === "function" && tool.name === "place_order"),
    false,
  );
  const followupInput = requests[1]?.input;
  assert.ok(Array.isArray(followupInput));
  const functionResult = followupInput.find(
    (step) => step.type === "function_result",
  );
  assert.ok(functionResult && functionResult.type === "function_result");
  if (typeof functionResult.result !== "string") {
    throw new Error("The chat function result was not serialized as text.");
  }
  const payload = JSON.parse(functionResult.result) as {
    restaurants: Array<{
      dishes: Array<{ id: string; veg_type: string; allergens: string[] }>;
    }>;
  };
  assert.ok(payload.restaurants.length > 0);
  for (const restaurant of payload.restaurants) {
    for (const dish of restaurant.dishes) {
      assert.equal(dish.veg_type, "veg");
      assert.equal(dish.allergens.includes("peanut"), false);
    }
  }
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(
    JSON.stringify(requests).includes("access-token"),
    false,
  );
});

test("previews do not place orders; only an explicit yes with a valid preview does", async () => {
  const fixture = createOperations();
  fixture.setCart({
    id: "cart-test",
    restaurant_id: "restaurant-test",
    restaurant_name: "Test restaurant",
    items: [],
    total: 0,
  });
  const requests: Interactions.CreateModelInteractionParamsStreaming[] = [];
  const client = fakeClient(
    [
      completedToolTurn(callStep("preview_order", {})),
      completedTextTurn("Please review the preview and reply yes to place it."),
      completedTextTurn("I’ll update that first."),
      completedTextTurn("Please reply with a clear yes to place the order."),
    ],
    requests,
  );
  let geminiCreations = 0;
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => {
      geminiCreations += 1;
      return client;
    },
  });

  const previewEvents = await post(handler, { message: "Place my order." });
  const previewEvent = previewEvents.find((event) => event.type === "preview");
  assert.ok(previewEvent);
  assert.equal(previewEvent.confirmationId, confirmationId);
  assert.equal(fixture.previewsCreated, 1);
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(
    requests.some((request) =>
      (request.tools ?? []).some(
        (tool) => tool.type === "function" && tool.name === "place_order",
      ),
    ),
    false,
  );
  const toolFollowup = JSON.stringify(requests[1]?.input);
  assert.equal(toolFollowup.includes(confirmationId), false);

  await post(handler, {
    message: "yes, change the quantity to two",
    pendingConfirmationId: confirmationId,
  });
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(geminiCreations, 2);

  await post(handler, {
    message: "go ahead",
    pendingConfirmationId: confirmationId,
  });
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(geminiCreations, 3);

  const confirmationEvents = await post(handler, {
    message: "yes",
    pendingConfirmationId: confirmationId,
  });
  assert.equal(fixture.placeAttempts, 1);
  assert.equal(fixture.ordersPlaced, 1);
  assert.equal(geminiCreations, 3);
  assert.ok(
    confirmationEvents.some(
      (event) =>
        event.type === "text" &&
        typeof event.text === "string" &&
        event.text.includes("Order placed"),
    ),
  );
  assert.ok(confirmationEvents.some((event) => event.type === "order_placed"));
});

test("supports quantity edits and item swaps through cart tools", async () => {
  const fixture = createOperations();
  fixture.setCart({
    id: "cart-test",
    restaurant_id: "restaurant-test",
    restaurant_name: "Test restaurant",
    items: [
      {
        dish_id: "dish-old",
        name: "Old dish",
        quantity: 1,
        unit_price: 100,
        line_total: 100,
      },
    ],
    total: 100,
  });
  const requests: Interactions.CreateModelInteractionParamsStreaming[] = [];
  const client = fakeClient(
    [
      completedToolTurn(
        callStep("set_cart_quantity", {
          dish_id: "dish-old",
          quantity: 2,
        }),
      ),
      completedTextTurn("Changed the quantity in your cart."),
      completedToolTurns([
        callStep("add_to_cart", {
          dish_id: "dish-replacement",
          quantity: 1,
        }),
        callStep("set_cart_quantity", {
          dish_id: "dish-old",
          quantity: 0,
        }),
      ]),
      completedTextTurn("Swapped the dish in your cart."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => client,
  });

  const quantityEvents = await post(handler, {
    message: "Change the quantity to two.",
  });
  assert.deepEqual(fixture.quantityCalls, [
    { dishId: "dish-old", quantity: 2 },
  ]);
  assert.ok(quantityEvents.some((event) => event.type === "confirmation_stale"));

  const swapEvents = await post(handler, {
    message: "Swap it for the paneer bowl.",
  });
  assert.deepEqual(fixture.addCalls, [
    { dishId: "dish-replacement", quantity: 1 },
  ]);
  assert.deepEqual(fixture.quantityCalls, [
    { dishId: "dish-old", quantity: 2 },
    { dishId: "dish-old", quantity: 0 },
  ]);
  assert.ok(swapEvents.some((event) => event.type === "cart"));
  assert.equal(fixture.ordersPlaced, 0);
});

test("rejects a yes without a valid preview and never calls the model", async () => {
  const fixture = createOperations();
  fixture.setCart(null);
  let geminiCreations = 0;
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => {
      geminiCreations += 1;
      return fakeClient([], []);
    },
  });

  const events = await post(handler, {
    message: "yes",
    pendingConfirmationId: "not-a-valid-confirmation-id",
  });
  assert.equal(fixture.placeAttempts, 1);
  assert.equal(fixture.ordersPlaced, 0);
  assert.equal(geminiCreations, 0);
  assert.ok(events.some((event) => event.type === "confirmation_stale"));
  assert.ok(events.some((event) => event.type === "done"));
});
