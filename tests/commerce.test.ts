import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateDistanceKm,
  calculateEtaMinutes,
  parseRestaurantFilters,
  searchRestaurants,
  getRestaurantMenu,
} from "../src/lib/commerce";
import {
  getDishById,
  getDishes,
  getRestaurantById,
} from "../src/lib/catalog";

function flattenDishes(results: ReturnType<typeof searchRestaurants>) {
  return results.flatMap((result) => result.dishes);
}

test("applies city, cuisine, restaurant rating, dish rating, and price filters", () => {
  const restaurant = getRestaurantById("R001");
  const dish = getDishById("D0001");
  assert.ok(restaurant);
  assert.ok(dish);

  const results = searchRestaurants({
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    minRestaurantRating: restaurant.rating,
    minDishRating: dish.rating,
    maxDishPrice: dish.price,
  });

  assert.ok(results.some((result) => result.restaurant.id === "R001"));
  for (const result of results) {
    assert.equal(result.restaurant.city, restaurant.city);
    assert.ok(
      result.restaurant.cuisine
        .toLowerCase()
        .includes(restaurant.cuisine.toLowerCase()),
    );
    assert.ok(result.restaurant.rating >= restaurant.rating);
    for (const match of result.dishes) {
      assert.ok(match.rating >= dish.rating);
      assert.ok(match.price <= dish.price);
    }
  }
});

test("enforces veg, eggetarian, jain, and nonveg preferences on mixed menus", () => {
  const mixedMenu = getRestaurantMenu("R001");
  assert.ok(mixedMenu);
  const vegDishes = flattenDishes(searchRestaurants({ diet: "veg" }));
  const eggDishes = flattenDishes(
    searchRestaurants({ diet: "eggetarian" }),
  );
  const jainDishes = flattenDishes(searchRestaurants({ diet: "jain" }));
  const nonvegDishes = flattenDishes(
    searchRestaurants({ diet: "nonveg" }),
  );

  assert.ok(vegDishes.length > 0);
  assert.ok(eggDishes.length > 0);
  assert.ok(jainDishes.length > 0);
  assert.ok(vegDishes.every((dish) => dish.veg_type === "veg"));
  assert.ok(
    eggDishes.every(
      (dish) => dish.veg_type === "veg" || dish.veg_type === "egg",
    ),
  );
  assert.ok(
    jainDishes.every(
      (dish) => dish.veg_type === "veg" && dish.jain_friendly,
    ),
  );
  assert.ok(nonvegDishes.length > 0);
  assert.ok(nonvegDishes.every((dish) => dish.veg_type === "nonveg"));
  const mixedMenuMatch = searchRestaurants({
    city: mixedMenu.restaurant.city,
    diet: "nonveg",
  }).find((result) => result.restaurant.id === mixedMenu.restaurant.id);
  assert.ok(mixedMenuMatch);
  assert.ok(mixedMenuMatch.dishes.length < mixedMenu.dishes.length);
  assert.ok(mixedMenuMatch.dishes.every((dish) => dish.veg_type === "nonveg"));
});

test("cuisine filtering returns only matching dishes from matching menus", () => {
  const results = searchRestaurants({ cuisine: "Biryani" });

  assert.ok(results.length > 0);
  for (const result of results) {
    assert.equal(result.restaurant.cuisine, "Biryani");
    assert.ok(
      result.dishes.every((dish) =>
        dish.name.toLowerCase().includes("biryani"),
      ),
    );
  }
});

test("spice-level query filters dishes and rejects unsupported levels", () => {
  const filters = parseRestaurantFilters(
    new URLSearchParams({ spice_level: "5" }),
  );
  assert.equal(filters.spiceLevel, 5);
  assert.ok(
    flattenDishes(searchRestaurants(filters)).every(
      (dish) => dish.spice_level === 5,
    ),
  );
  assert.throws(
    () => parseRestaurantFilters(new URLSearchParams({ spice_level: "2.5" })),
    /spice_level must be one of/,
  );
});

test("named spice categories map to matching catalog levels including zero", () => {
  const categories = [
    { value: "mild", levels: [0, 1, 2] },
    { value: "medium", levels: [3] },
    { value: "spicy", levels: [4] },
    { value: "very_spicy", levels: [5] },
  ] as const;

  for (const { value, levels } of categories) {
    const filters = parseRestaurantFilters(
      new URLSearchParams({ spice_category: value }),
    );
    const matchingDishes = flattenDishes(searchRestaurants(filters));

    assert.deepEqual(filters.spiceLevels, levels);
    assert.ok(matchingDishes.length > 0);
    assert.ok(
      matchingDishes.every((dish) =>
        levels.some((level) => level === dish.spice_level),
      ),
    );
  }

  assert.ok(
    flattenDishes(
      searchRestaurants(
        parseRestaurantFilters(new URLSearchParams({ spice_category: "mild" })),
      ),
    ).some((dish) => dish.spice_level === 0),
  );
});

test("normalizes allergen names and excludes every matching dish", () => {
  const allergen = getDishes().flatMap((dish) => dish.allergens)[0];
  assert.ok(allergen);
  const queryValue = allergen.replaceAll("_", " ").toUpperCase();
  const filters = parseRestaurantFilters(
    new URLSearchParams({ allergens: queryValue }),
  );
  assert.deepEqual(filters.allergens, [allergen]);

  const results = searchRestaurants(filters);
  assert.ok(results.length > 0);
  assert.ok(
    flattenDishes(results).every(
      (dish) =>
        !dish.allergens.some(
          (item) =>
            item.toLowerCase().replace(/[\s_]+/g, "") ===
            allergen.toLowerCase().replace(/[\s_]+/g, ""),
        ),
    ),
  );
});

test("calculates and filters inspectable Haversine ETA estimates", () => {
  const restaurant = getRestaurantById("R001");
  const dish = getDishById("D0001");
  assert.ok(restaurant);
  assert.ok(dish);
  assert.equal(
    calculateDistanceKm(restaurant, {
      latitude: restaurant.lat,
      longitude: restaurant.lng,
    }),
    0,
  );
  assert.equal(calculateEtaMinutes(0, dish.prep_minutes), dish.prep_minutes);
  assert.ok(calculateDistanceKm(restaurant, { latitude: 0, longitude: 1 }) > 0);

  const atRestaurant = searchRestaurants({
    city: restaurant.city,
    userLatitude: restaurant.lat,
    userLongitude: restaurant.lng,
  });
  const firstMatch = atRestaurant
    .find((result) => result.restaurant.id === restaurant.id)
    ?.dishes.find((match) => match.id === dish.id);
  assert.ok(firstMatch);
  assert.equal(firstMatch.distance_km, 0);
  assert.equal(firstMatch.eta_minutes, dish.prep_minutes);

  const bounded = searchRestaurants({
    city: restaurant.city,
    userLatitude: restaurant.lat,
    userLongitude: restaurant.lng,
    maxEtaMinutes: dish.prep_minutes - 1,
  });
  assert.ok(
    !flattenDishes(bounded).some((match) => match.id === dish.id),
  );
  assert.ok(
    flattenDishes(bounded).every(
      (match) => match.eta_minutes <= dish.prep_minutes - 1,
    ),
  );
});

test("returns the official R001 menu and its 25 dishes", () => {
  const menu = getRestaurantMenu("R001");
  assert.ok(menu);
  assert.equal(menu.restaurant.id, "R001");
  assert.equal(menu.dishes.length, 25);
  assert.equal(menu.dishes[0].id, "D0001");
  assert.equal(menu.dishes[0].restaurant_id, "R001");
});

test("rejects partial user coordinates", () => {
  assert.throws(
    () => parseRestaurantFilters(new URLSearchParams({ user_lat: "12.9" })),
    /user_lat and user_lng must be supplied together/,
  );
});

