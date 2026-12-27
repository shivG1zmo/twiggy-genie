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
  const addedDishIds: string[] = [];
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
      if (pastOrdersUnavailable) {
        throw new CommerceOperationError("Past orders could not be loaded.");
      }
      return orders;
    },
    async placeOrder() {
      throw new Error("Unexpected placeOrder call.");
    },
    async previewOrder() {
      throw new Error("Unexpected previewOrder call.");
    },
    async setCartQuantity() {
      throw new Error("Unexpected setCartQuantity call.");
    },
  };
  return { operations, addedDishIds };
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
