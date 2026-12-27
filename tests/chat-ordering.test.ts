import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getDishById,
  getRestaurantById,
} from "../src/lib/catalog";
import { searchRestaurants } from "../src/lib/commerce";
import { createChatOrderingPostHandler } from "../src/lib/chat-ordering";
import {
  CommerceOperationError,
  type CommerceOperations,
  type ProfilePreferences,
  type UserCart,
  type UserOrder,
} from "../src/lib/user-commerce";
import { RESTAURANT_CITIES } from "../src/types/catalog";

function createOperations(
  preferences: ProfilePreferences,
  orders: UserOrder[] = [],
  pastOrdersUnavailable = false,
) {
  const confirmationId = "checkout-confirmation-id-long-enough";
  const addedDishIds: string[] = [];
  const storedOrders = [...orders];
  let previewCount = 0;
  let placementCount = 0;
  let historyCount = 0;
  let cart: UserCart | null = null;
  const operations: CommerceOperations = {
    async addToCart(dishId) {
      const dish = getDishById(dishId);
      const restaurant = dish
        ? getRestaurantById(dish.restaurant_id)
        : undefined;
      if (!dish || !restaurant) {
        throw new Error("The test dish is missing.");
      }
      addedDishIds.push(dishId);
      cart = {
        id: "cart-test",
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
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
      };
      return cart;
    },
    async cancelOrder() {
      throw new Error("Unexpected cancelOrder call.");
    },
    async getCart() {
      return cart;
    },
    async getPreferences() {
      return preferences;
    },
    async listOrders() {
      historyCount += 1;
      if (pastOrdersUnavailable) {
        throw new CommerceOperationError("Past orders could not be loaded.");
      }
      return storedOrders;
    },
    async placeOrder(requestedConfirmationId) {
      placementCount += 1;
      if (
        requestedConfirmationId !== confirmationId ||
        !cart ||
        cart.items.length === 0
      ) {
        throw new Error("The checkout confirmation is invalid.");
      }
      const order: UserOrder = {
        id: "order-checkout-1",
        restaurant_id: cart.restaurant_id,
        status: "placed",
        items: cart.items,
        total: cart.total,
        created_at: "2026-12-27T12:00:00.000Z",
        updated_at: "2026-12-27T12:00:00.000Z",
      };
      storedOrders.unshift(order);
      cart = { ...cart, items: [], total: 0 };
      return order;
    },
    async previewOrder() {
      previewCount += 1;
      if (!cart || cart.items.length === 0) {
        throw new Error("Cannot preview an empty cart.");
      }
      return {
        confirmationId,
        expiresAt: "2026-12-27T12:05:00.000Z",
        restaurant_id: cart.restaurant_id,
        items: cart.items,
        total: cart.total,
      };
    },
    async setCartQuantity() {
      throw new Error("Unexpected setCartQuantity call.");
    },
  };
  return {
    operations,
    addedDishIds,
    get previewCount() {
      return previewCount;
    },
    get placementCount() {
      return placementCount;
    },
    get historyCount() {
      return historyCount;
    },
  };
}

async function post(
  handler: (request: Request) => Promise<Response>,
  body: Record<string, unknown>,
) {
  return handler(
    new Request("http://localhost/api/chat/ordering", {
      method: "POST",
      headers: {
        authorization: "Bearer signed-in-user-token",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}

test("ranks all matching restaurant-dish options and enforces profile and request filters", async () => {
  const expectedByCity = RESTAURANT_CITIES.map((city) => ({
    city,
    matches: searchRestaurants({
      city,
      cuisine: "Biryani",
      diet: "nonveg",
      allergens: ["peanut"],
      maxDishPrice: 239,
    })
      .filter(({ restaurant }) => restaurant.is_open)
      .flatMap(({ restaurant, dishes }) =>
        dishes
          .filter((dish) => dish.spice_level === 4)
          .map((dish) => ({
            restaurant,
            dish,
          })),
      )
      .sort(
        (left, right) =>
          right.dish.rating - left.dish.rating ||
          right.restaurant.rating - left.restaurant.rating ||
          left.restaurant.name.localeCompare(right.restaurant.name) ||
          left.dish.name.localeCompare(right.dish.name) ||
          left.dish.id.localeCompare(right.dish.id),
      ),
  })).find(({ matches }) => matches.length > 0);
  assert.ok(expectedByCity);

  const fixture = createOperations({
    diet: "nonveg",
    allergens: ["peanut"],
    city: expectedByCity.city,
    budget: 240,
  });
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const response = await post(handler, {
    action: "message",
    message: "Find me spicy biryani under ₹250",
  });
  assert.equal(response.status, 200);
  const result = (await response.json()) as {
    options: {
      dish_id: string;
      price: number;
      dish_rating: number;
      spice_level: number;
      spice_label: string;
    }[];
  };

  assert.deepEqual(
    result.options.map((option) => option.dish_id),
    expectedByCity.matches.map(({ dish }) => dish.id),
  );
  assert.ok(
    result.options.every(
      (option) => option.price < 250 && option.spice_level === 4,
    ),
  );
  assert.ok(result.options.every((option) => option.spice_label === "Spicy"));
  assert.ok(
    result.options.every((option) => option.dish_rating <= 5),
  );
  assert.deepEqual(fixture.addedDishIds, []);
  const outsideTopThree = result.options[3];
  assert.ok(outsideTopThree);
  const rejectedSelection = await post(handler, {
    action: "select",
    dish_id: outsideTopThree.dish_id,
    message: "Find me spicy biryani under ₹250",
  });
  assert.equal(rejectedSelection.status, 400);
  assert.deepEqual(fixture.addedDishIds, []);
});

test("only an eligible top-three selection adds its exact restaurant-dish option", async () => {
  const profile: ProfilePreferences = {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 500,
  };
  const fixture = createOperations(profile);
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const suggestionResponse = await post(handler, { action: "suggestions" });
  const suggestions = (await suggestionResponse.json()) as {
    suggestions: { dish_id: string }[];
  };
  const chosen = suggestions.suggestions[0];
  assert.ok(chosen);
  assert.deepEqual(fixture.addedDishIds, []);

  const request = `Find me ${getDishById(chosen.dish_id)?.name}`;
  const optionsResponse = await post(handler, {
    action: "message",
    message: request,
  });
  const matches = (await optionsResponse.json()) as {
    options: { dish_id: string }[];
  };
  const selected = matches.options[0];
  assert.ok(selected);
  assert.deepEqual(fixture.addedDishIds, []);

  const response = await post(handler, {
    action: "select",
    dish_id: selected.dish_id,
    message: request,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(fixture.addedDishIds, [selected.dish_id]);
  const result = (await response.json()) as {
    kind: string;
    cart: { items: { dish_id: string }[] };
  };
  assert.equal(result.kind, "added");
  assert.equal(result.cart.items[0]?.dish_id, selected.dish_id);
});

test("a typed add-to-cart request adds a unique explicitly named dish", async () => {
  const profile: ProfilePreferences = {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 500,
  };
  const candidates = searchRestaurants({
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    maxDishPrice: profile.budget,
  })
    .filter(({ restaurant }) => restaurant.is_open)
    .flatMap(({ restaurant, dishes }) =>
      dishes.map((dish) => ({ restaurant, dish })),
    );
  const chosen = candidates.find(
    ({ dish }) =>
      candidates.filter((candidate) => candidate.dish.name === dish.name)
        .length === 1,
  );
  assert.ok(chosen);

  const fixture = createOperations(profile);
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const response = await post(handler, {
    action: "message",
    message: `Please add ${chosen.dish.name} to my cart`,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(fixture.addedDishIds, [chosen.dish.id]);
  const result = (await response.json()) as {
    kind: string;
    cart: { items: { dish_id: string }[] };
  };
  assert.equal(result.kind, "added");
  assert.equal(result.cart.items[0]?.dish_id, chosen.dish.id);
});

test("past-order suggestions prioritize recent safe dishes without adding them", async () => {
  const preferences: ProfilePreferences = {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 500,
  };
  const allowed = searchRestaurants({
    city: preferences.city,
    diet: preferences.diet,
    allergens: preferences.allergens,
    maxDishPrice: preferences.budget,
  })
    .filter(({ restaurant }) => restaurant.is_open)
    .flatMap(({ dishes }) => dishes);
  const recentlyOrdered = allowed[allowed.length - 1];
  assert.ok(recentlyOrdered);
  const order: UserOrder = {
    id: "order-recent",
    restaurant_id: recentlyOrdered.restaurant_id,
    status: "delivered",
    items: [
      {
        dish_id: recentlyOrdered.id,
        name: recentlyOrdered.name,
        quantity: 1,
        unit_price: recentlyOrdered.price,
        line_total: recentlyOrdered.price,
      },
    ],
    total: recentlyOrdered.price,
    created_at: "2026-12-27T12:00:00.000Z",
    updated_at: "2026-12-27T12:00:00.000Z",
  };
  const fixture = createOperations(preferences, [order]);
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const response = await post(handler, { action: "suggestions" });
  const result = (await response.json()) as {
    historyAvailable: boolean;
    suggestions: { dish_id: string }[];
  };

  assert.equal(result.historyAvailable, true);
  assert.equal(result.suggestions[0]?.dish_id, recentlyOrdered.id);
  assert.deepEqual(fixture.addedDishIds, []);
});

test("profile and menu suggestions remain available when order history fails", async () => {
  const fixture = createOperations(
    {
      diet: "veg",
      allergens: [],
      city: "Pune",
      budget: 500,
    },
    [],
    true,
  );
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const response = await post(handler, { action: "suggestions" });
  const result = (await response.json()) as {
    historyAvailable: boolean;
    message: string;
    suggestions: { dish_id: string }[];
  };

  assert.equal(result.historyAvailable, false);
  assert.match(result.message, /profile and the menu/);
  assert.ok(result.suggestions.length > 0);
  assert.deepEqual(fixture.addedDishIds, []);
});

test("checkout previews without placing, places explicitly, and refreshes user orders", async () => {
  const profile: ProfilePreferences = {
    diet: "veg",
    allergens: [],
    city: "Pune",
    budget: 500,
  };
  const fixture = createOperations(profile);
  const handler = createChatOrderingPostHandler(async () => fixture.operations);
  const dish = searchRestaurants({
    city: profile.city,
    diet: profile.diet,
    allergens: profile.allergens,
    maxDishPrice: profile.budget,
  })
    .find(({ restaurant }) => restaurant.is_open)
    ?.dishes[0];
  assert.ok(dish);
  await fixture.operations.addToCart(dish.id);

  const previewResponse = await post(handler, { action: "checkout_preview" });
  assert.equal(previewResponse.status, 200);
  const previewResult = (await previewResponse.json()) as {
    kind: string;
    preview: {
      confirmationId: string;
      items: { dish_id: string }[];
      total: number;
      eta_minutes: number;
      restaurant_name: string;
    };
  };
  assert.equal(previewResult.kind, "checkout_preview");
  assert.equal(previewResult.preview.items[0]?.dish_id, dish.id);
  assert.equal(previewResult.preview.total, dish.price);
  assert.ok(previewResult.preview.eta_minutes > 0);
  assert.ok(previewResult.preview.restaurant_name);
  assert.equal(fixture.previewCount, 1);
  assert.equal(fixture.placementCount, 0);

  const placementResponse = await post(handler, {
    action: "place_order",
    confirmationId: previewResult.preview.confirmationId,
  });
  assert.equal(placementResponse.status, 200);
  const placementResult = (await placementResponse.json()) as {
    kind: string;
    order: { id: string; status: string; restaurant_name: string };
  };
  assert.equal(placementResult.kind, "order_placed");
  assert.equal(placementResult.order.status, "placed");
  assert.ok(placementResult.order.restaurant_name);
  assert.equal(fixture.placementCount, 1);

  const historyResponse = await post(handler, { action: "order_history" });
  assert.equal(historyResponse.status, 200);
  const historyResult = (await historyResponse.json()) as {
    kind: string;
    orders: { id: string; status: string }[];
  };
  assert.equal(historyResult.kind, "order_history");
  assert.equal(historyResult.orders[0]?.id, placementResult.order.id);
  assert.equal(historyResult.orders[0]?.status, "placed");
  assert.equal(fixture.historyCount, 1);
});

