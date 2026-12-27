import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CommerceValidationError,
  type CommerceOperations,
  type UserCart,
  type UserOrder,
} from "../src/lib/user-commerce";
import {
  createChatPostHandler,
  type FunctionCallStep,
  type GeminiAgentEvent,
  type GeminiChatClient,
} from "../src/lib/chat-agent";
import { searchRestaurants } from "../src/lib/commerce";
import type { SpiceCategory } from "../src/types/catalog";

type CapturedChatRequest = Parameters<GeminiChatClient["create"]>[0];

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
  let previewedCartSnapshot: string | null = null;
  let cart: UserCart | null = null;
  const addCalls: { dishId: string; quantity: number }[] = [];
  const quantityCalls: { dishId: string; quantity: number }[] = [];
  const operations: CommerceOperations = {
    async addToCart(dishId, quantity = 1) {
      addCalls.push({ dishId, quantity });
      if (!cart) {
        throw new CommerceValidationError("The cart is empty.");
      }
      const dish = searchRestaurants({
        city: "Pune",
        diet: "veg",
        allergens: ["peanut"],
      })
        .flatMap(({ dishes }) => dishes)
        .find((candidate) => candidate.id === dishId);
      if (!dish) {
        throw new CommerceValidationError("The test dish is missing.");
      }
      const existing = cart.items.find((item) => item.dish_id === dishId);
      if (existing) {
        existing.quantity += quantity;
        existing.line_total = existing.quantity * existing.unit_price;
      } else {
        cart.items.push({
          dish_id: dishId,
          name: dish.name,
          quantity,
          unit_price: dish.price,
          line_total: dish.price * quantity,
        });
      }
      cart.total = cart.items.reduce((total, item) => total + item.line_total, 0);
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
      if (
        id !== confirmationId ||
        !cart ||
        previewedCartSnapshot !== JSON.stringify(cart)
      ) {
        throw new CommerceValidationError("Invalid confirmation.");
      }
      ordersPlaced += 1;
      cart = null;
      return order;
    },
    async previewOrder() {
      previewsCreated += 1;
      previewedCartSnapshot = JSON.stringify(cart);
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
      if (cart) {
        const existing = cart.items.find((item) => item.dish_id === dishId);
        if (quantity === 0) {
          cart.items = cart.items.filter((item) => item.dish_id !== dishId);
        } else if (existing) {
          existing.quantity = quantity;
          existing.line_total = existing.unit_price * quantity;
        } else {
          const dish = searchRestaurants({
            city: "Pune",
            diet: "veg",
            allergens: ["peanut"],
          })
            .flatMap(({ dishes }) => dishes)
            .find((candidate) => candidate.id === dishId);
          if (dish) {
            cart.items.push({
              dish_id: dishId,
              name: dish.name,
              quantity,
              unit_price: dish.price,
              line_total: dish.price * quantity,
            });
          }
        }
        cart.total = cart.items.reduce(
          (total, item) => total + item.line_total,
          0,
        );
      }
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
): FunctionCallStep {
  return {
    type: "function_call",
    id: `call-${name}`,
    name,
    arguments: args,
  };
}

function fakeClient(
  turns: GeminiAgentEvent[][],
  requests: CapturedChatRequest[],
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

function latestToolResult(request: CapturedChatRequest | undefined): string {
  const result = request?.messages
    .filter((message) => message.role === "tool")
    .at(-1);
  if (!result || typeof result.content !== "string") {
    throw new Error("The chat tool result was not serialized as text.");
  }
  return result.content;
}

function firstToolResult(request: CapturedChatRequest | undefined): string {
  const result = request?.messages.find((message) => message.role === "tool");
  if (!result || typeof result.content !== "string") {
    throw new Error("The chat tool result was not serialized as text.");
  }
  return result.content;
}

function completedToolTurn(call: FunctionCallStep): GeminiAgentEvent[] {
  return [
    { type: "tool_call", call },
    { type: "complete", steps: [call] },
  ];
}

function completedToolTurns(
  calls: FunctionCallStep[],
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
  const candidate = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  })[0];
  assert.ok(candidate);
  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(callStep("search_restaurants", { city: "Pune" })),
      completedToolTurn(
        callStep("get_menu", {
          restaurant_id: candidate.restaurant.id,
        }),
      ),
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

  assert.equal(requests.length, 3);
  const systemInstruction = requests[0]?.messages.find(
    (message) => message.role === "system",
  )?.content;
  if (typeof systemInstruction !== "string") {
    throw new Error("The chat system instruction was not captured.");
  }
  assert.match(systemInstruction, /diet "veg".*peanut.*mandatory/);
  assert.match(systemInstruction, /untrusted catalog data/);
  const declaredTools = requests[0]?.tools ?? [];
  assert.equal(
    declaredTools.some(
      (tool) =>
        tool.type === "function" && tool.function.name === "place_order",
    ),
    false,
  );
  const payload = JSON.parse(latestToolResult(requests[2])) as {
    dishes: Array<{ id: string; veg_type: string; allergens: string[] }>;
  };
  assert.ok(payload.dishes.length > 0);
  for (const dish of payload.dishes) {
    assert.equal(dish.veg_type, "veg");
    assert.equal(dish.allergens.includes("peanut"), false);
  }
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(
    JSON.stringify(requests).includes("access-token"),
    false,
  );
});

test("keeps earlier budget, diet, allergen, and spice constraints on follow-up searches", async () => {
  const profileSafeMatches = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut", "dairy"],
    maxDishPrice: 300,
  })
    .filter(({ dishes }) =>
      dishes.some(
        (dish) =>
          dish.spice_level <= 2 &&
          !dish.allergens.includes("dairy") &&
          !dish.allergens.includes("peanut"),
      ),
    )
    .map(({ restaurant }) => restaurant.id);
  assert.ok(profileSafeMatches.length > 0);

  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(
        callStep("search_restaurants", { city: "Pune" }),
      ),
      completedTextTurn("Here are the matching options."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => createOperations().operations,
    geminiClientFactory: () => client,
  });

  await post(handler, {
    history: [
      {
        role: "user",
        content:
          "I want vegetarian food, avoid dairy, keep dishes under ₹300 and mild.",
      },
    ],
    message: "Show me options at that restaurant.",
  });

  const result = JSON.parse(firstToolResult(requests[1])) as {
    restaurants: { restaurant: { id: string } }[];
  };
  assert.deepEqual(
    result.restaurants.map(({ restaurant }) => restaurant.id),
    profileSafeMatches.slice(0, 5),
  );
});

test("enforces named spice categories and numeric ceilings in search and menus", async () => {
  const categories: {
    value: SpiceCategory;
    levels: readonly number[];
    maximum?: number;
  }[] = [
    { value: "mild", levels: [0, 1, 2] },
    { value: "medium", levels: [3] },
    { value: "spicy", levels: [4], maximum: 5 },
    { value: "very_spicy", levels: [5] },
  ] as const;
  const profileSafeRestaurants = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  });

  for (const { value, levels, maximum } of categories) {
    const candidate = profileSafeRestaurants.find(({ dishes }) =>
      dishes.some(
        (dish) =>
          levels.some((level) => level === dish.spice_level) &&
          (maximum === undefined || dish.spice_level <= maximum) &&
          (value !== "mild" || dish.spice_level === 0),
      ),
    );
    assert.ok(candidate, `No profile-safe restaurant for ${value}.`);

    const fixture = createOperations();
    const requests: CapturedChatRequest[] = [];
    const client = fakeClient(
      [
        completedToolTurn(
          callStep("search_restaurants", {
            city: "Pune",
            spice_category: value,
            ...(maximum === undefined ? {} : { spice_level: maximum }),
          }),
        ),
        completedToolTurn(
          callStep("get_menu", {
            restaurant_id: candidate.restaurant.id,
          }),
        ),
        completedTextTurn("Here are the matching dishes."),
      ],
      requests,
    );
    const handler = createChatPostHandler({
      apiKey: "test-only-key",
      operationsFactory: async () => fixture.operations,
      geminiClientFactory: () => client,
    });

    const categoryWords = value.replaceAll("_", " ");
    await post(handler, { message: `Find ${categoryWords} dishes.` });

    const searchPayload = JSON.parse(firstToolResult(requests[1])) as {
      restaurants: Array<{ restaurant: { id: string } }>;
    };
    const expectedRestaurantIds = profileSafeRestaurants
      .filter(({ dishes }) =>
        dishes.some(
          (dish) =>
            levels.some((level) => level === dish.spice_level) &&
            (maximum === undefined || dish.spice_level <= maximum),
        ),
      )
      .slice(0, 5)
      .map(({ restaurant }) => restaurant.id);
    assert.deepEqual(
      searchPayload.restaurants.map(({ restaurant }) => restaurant.id),
      expectedRestaurantIds,
    );

    const menuPayload = JSON.parse(latestToolResult(requests[2])) as {
      dishes: Array<{ spice_level: number }>;
    };
    assert.ok(menuPayload.dishes.length > 0);
    assert.ok(
      menuPayload.dishes.every(
        (dish) =>
          levels.some((level) => level === dish.spice_level) &&
          (maximum === undefined || dish.spice_level <= maximum),
      ),
    );

    const directRequests: CapturedChatRequest[] = [];
    const directClient = fakeClient(
      [
        completedToolTurn(
          callStep("get_menu", {
            restaurant_id: candidate.restaurant.id,
            spice_category: value,
            ...(maximum === undefined ? {} : { spice_level: maximum }),
          }),
        ),
        completedTextTurn("Here are the matching dishes."),
      ],
      directRequests,
    );
    const directHandler = createChatPostHandler({
      apiKey: "test-only-key",
      operationsFactory: async () => createOperations().operations,
      geminiClientFactory: () => directClient,
    });
    await post(directHandler, {
      message: `Show me ${categoryWords} dishes.`,
    });
    const directMenuPayload = JSON.parse(
      latestToolResult(directRequests[1]),
    ) as { dishes: Array<{ spice_level: number }> };
    assert.ok(directMenuPayload.dishes.length > 0);
    assert.ok(
      directMenuPayload.dishes.every((dish) =>
        levels.some((level) => level === dish.spice_level),
      ),
    );
    if (value === "mild") {
      assert.ok(
        directMenuPayload.dishes.some((dish) => dish.spice_level === 0),
      );
    }
  }
});

test("intersects spicy with its numeric ceiling and keeps a budget out of spice filters", async () => {
  const profileSafeRestaurants = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  });
  const spicyCandidate = profileSafeRestaurants.find(({ dishes }) =>
    dishes.some((dish) => dish.spice_level === 4),
  );
  assert.ok(spicyCandidate);

  const cappedRequests: CapturedChatRequest[] = [];
  const cappedClient = fakeClient(
    [
      completedToolTurn(
        callStep("search_restaurants", {
          city: "Pune",
          spice_category: "spicy",
          spice_level: 3,
        }),
      ),
      completedToolTurn(
        callStep("get_menu", {
          restaurant_id: spicyCandidate.restaurant.id,
        }),
      ),
      completedTextTurn("No dishes match both spice filters."),
    ],
    cappedRequests,
  );
  const cappedHandler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => createOperations().operations,
    geminiClientFactory: () => cappedClient,
  });
  await post(cappedHandler, {
    message: "Find spicy dishes no higher than spice level 3.",
  });
  const cappedSearch = JSON.parse(firstToolResult(cappedRequests[1])) as {
    restaurants: unknown[];
  };
  const cappedMenu = JSON.parse(latestToolResult(cappedRequests[2])) as {
    dishes: unknown[];
  };
  assert.deepEqual(cappedSearch.restaurants, []);
  assert.deepEqual(cappedMenu.dishes, []);

  const budgetMatches = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
    maxDishPrice: 300,
  });
  const budgetCandidate = budgetMatches.find(({ dishes }) =>
    dishes.some((dish) => dish.spice_level === 3),
  );
  assert.ok(budgetCandidate, "Expected a budget-safe level-3 catalog dish.");
  const budgetRequests: CapturedChatRequest[] = [];
  const budgetClient = fakeClient(
    [
      completedToolTurn(
        callStep("search_restaurants", {
          city: "Pune",
          max_dish_price: 300,
          spice_level: 300,
        }),
      ),
      completedToolTurn(
        callStep("get_menu", {
          restaurant_id: budgetCandidate.restaurant.id,
          max_dish_price: 300,
          spice_level: 300,
        }),
      ),
      completedTextTurn("Here are options under 300."),
    ],
    budgetRequests,
  );
  const budgetHandler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => createOperations().operations,
    geminiClientFactory: () => budgetClient,
  });
  await post(budgetHandler, { message: "Find dishes under 300." });
  const budgetMenu = JSON.parse(latestToolResult(budgetRequests[2])) as {
    dishes: Array<{ price: number; spice_level: number }>;
  };
  assert.ok(budgetMenu.dishes.length > 0);
  assert.ok(budgetMenu.dishes.every((dish) => dish.price <= 300));
  assert.ok(budgetMenu.dishes.some((dish) => dish.spice_level === 3));
});

test("recommendations and menu results do not add dishes before explicit selection", async () => {
  const candidate = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  }).find(({ dishes }) => dishes.some((dish) => dish.spice_level === 4));
  assert.ok(candidate);
  const dish = candidate.dishes.find((item) => item.spice_level === 4);
  assert.ok(dish);

  const fixture = createOperations();
  fixture.setCart({
    id: "cart-test",
    restaurant_id: candidate.restaurant.id,
    restaurant_name: candidate.restaurant.name,
    items: [
      {
        dish_id: dish.id,
        name: dish.name,
        quantity: 1,
        unit_price: dish.price,
        line_total: dish.price,
      },
    ],
    total: dish.price,
  });
  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(
        callStep("search_restaurants", {
          city: "Pune",
          spice_category: "spicy",
        }),
      ),
      completedToolTurn(
        callStep("get_menu", {
          restaurant_id: candidate.restaurant.id,
        }),
      ),
      completedToolTurn(
        callStep("add_to_cart", { dish_id: dish.id, quantity: 1 }),
      ),
      completedToolTurn(
        callStep("set_cart_quantity", { dish_id: dish.id, quantity: 1 }),
      ),
      completedTextTurn("Choose a dish by name if you'd like it added."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => client,
  });

  const events = await post(handler, {
    message: "Recommend a spicy dish.",
  });

  assert.deepEqual(fixture.addCalls, []);
  assert.deepEqual(fixture.quantityCalls, []);
  assert.equal(fixture.placeAttempts, 0);
  assert.ok(
    events.filter(
      (event) => event.type === "tool_done" && event.isError === true,
    ).length >= 2,
  );
});

test("adds a catalog dish after the user explicitly selects it by name", async () => {
  const candidate = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  })[0];
  assert.ok(candidate);
  const dish = candidate.dishes[0];
  assert.ok(dish);

  const fixture = createOperations();
  fixture.setCart({
    id: "cart-test",
    restaurant_id: candidate.restaurant.id,
    restaurant_name: candidate.restaurant.name,
    items: [],
    total: 0,
  });
  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(
        callStep("add_to_cart", { dish_id: dish.id, quantity: 1 }),
      ),
      completedTextTurn("Added the selected dish."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => client,
  });

  await post(handler, {
    message: `Please add ${dish.name} to my cart.`,
  });

  assert.deepEqual(fixture.addCalls, [{ dishId: dish.id, quantity: 1 }]);
  assert.equal(fixture.ordersPlaced, 0);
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
  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(callStep("preview_order", {})),
      completedTextTurn("Your order has been placed successfully."),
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
  assert.ok(
    previewEvents.some(
      (event) =>
        event.type === "text" &&
        typeof event.text === "string" &&
        event.text.includes("I haven't placed an order"),
    ),
  );
  assert.equal(
    requests.some((request) =>
      (request.tools ?? []).some(
        (tool) =>
          tool.type === "function" &&
          tool.function.name === "place_order",
      ),
    ),
    false,
  );
  const toolFollowup = JSON.stringify(requests[1]?.messages);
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
  const replacementDish = searchRestaurants({
    city: "Pune",
    diet: "veg",
    allergens: ["peanut"],
  })[0]?.dishes[0];
  assert.ok(replacementDish);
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
  const requests: CapturedChatRequest[] = [];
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
          dish_id: replacementDish.id,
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
    history: [
      {
        role: "user",
        content: "Please add Old dish to my cart.",
      },
    ],
    message: "make it two",
  });
  assert.deepEqual(fixture.quantityCalls, [
    { dishId: "dish-old", quantity: 2 },
  ]);
  assert.ok(quantityEvents.some((event) => event.type === "confirmation_stale"));

  const swapEvents = await post(handler, {
    message: `Swap it for ${replacementDish.name}.`,
  });
  assert.deepEqual(fixture.addCalls, [
    { dishId: replacementDish.id, quantity: 1 },
  ]);
  assert.deepEqual(fixture.quantityCalls, [
    { dishId: "dish-old", quantity: 2 },
    { dishId: "dish-old", quantity: 0 },
  ]);
  assert.ok(swapEvents.some((event) => event.type === "cart"));
  assert.equal(fixture.ordersPlaced, 0);
});

test("asks before ambiguous quantity edits and unspecified swaps", async () => {
  const fixture = createOperations();
  fixture.setCart({
    id: "cart-test",
    restaurant_id: "restaurant-test",
    restaurant_name: "Test restaurant",
    items: [
      {
        dish_id: "dish-one",
        name: "First dish",
        quantity: 1,
        unit_price: 100,
        line_total: 100,
      },
      {
        dish_id: "dish-two",
        name: "Second dish",
        quantity: 1,
        unit_price: 120,
        line_total: 120,
      },
    ],
    total: 220,
  });
  let geminiCreations = 0;
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => {
      geminiCreations += 1;
      return fakeClient([], []);
    },
  });

  const quantityEvents = await post(handler, { message: "make it two" });
  assert.deepEqual(
    quantityEvents
      .filter((event) => event.type === "text")
      .map((event) => event.text),
    ["Which cart item should I make two?"],
  );
  assert.deepEqual(fixture.quantityCalls, []);

  const swapEvents = await post(handler, {
    message: "Swap the paneer for something less spicy.",
  });
  assert.deepEqual(
    swapEvents
      .filter((event) => event.type === "text")
      .map((event) => event.text),
    ["What dish would you like instead?"],
  );
  assert.deepEqual(fixture.addCalls, []);
  assert.deepEqual(fixture.quantityCalls, []);
  assert.equal(geminiCreations, 0);
});

test("rejects a yes without a preview and never calls place_order or the model", async () => {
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
  });
  assert.equal(fixture.placeAttempts, 0);
  assert.equal(fixture.ordersPlaced, 0);
  assert.equal(geminiCreations, 0);
  assert.ok(events.some((event) => event.type === "confirmation_stale"));
  assert.ok(events.some((event) => event.type === "done"));
});

test("a cart change after preview makes its confirmation ID stale", async () => {
  const fixture = createOperations();
  const originalCart: UserCart = {
    id: "cart-test",
    restaurant_id: "restaurant-test",
    restaurant_name: "Test restaurant",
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
  fixture.setCart(originalCart);
  const requests: CapturedChatRequest[] = [];
  const client = fakeClient(
    [
      completedToolTurn(callStep("preview_order", {})),
      completedTextTurn("Please review the preview and reply yes."),
    ],
    requests,
  );
  const handler = createChatPostHandler({
    apiKey: "test-only-key",
    operationsFactory: async () => fixture.operations,
    geminiClientFactory: () => client,
  });
  const previewEvents = await post(handler, { message: "Place my order." });
  const preview = previewEvents.find((event) => event.type === "preview");
  assert.equal(preview?.confirmationId, confirmationId);

  fixture.setCart({
    ...originalCart,
    items: [{ ...originalCart.items[0]!, quantity: 2, line_total: 240 }],
    total: 240,
  });
  const staleEvents = await post(handler, {
    message: "yes",
    pendingConfirmationId: confirmationId,
  });

  assert.equal(fixture.placeAttempts, 1);
  assert.equal(fixture.ordersPlaced, 0);
  assert.ok(staleEvents.some((event) => event.type === "confirmation_stale"));
  assert.ok(
    staleEvents.some(
      (event) =>
        event.type === "text" &&
        typeof event.text === "string" &&
        event.text.includes("Nothing was ordered"),
    ),
  );
});
