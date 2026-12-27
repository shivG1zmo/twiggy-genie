import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RestaurantSearchResults, {
  sortRestaurantMatches,
  type RestaurantSearchState,
} from "../src/app/restaurant-search-results";
import { buildRestaurantSearchUrl } from "../src/lib/restaurant-search-request";
import {
  SPICE_CATEGORY_LEVELS,
  SPICE_CATEGORY_VALUES,
} from "../src/types/catalog";
import type { RestaurantSearchResponse } from "../src/types/restaurant-search";

const result: RestaurantSearchResponse = {
  restaurants: [
    {
      restaurant: {
        id: "R001",
        name: "A Real Restaurant",
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Freshly prepared local dishes.",
        lat: 12.9,
        lng: 77.6,
        rating: 4.5,
        open_hours: "10:00-22:00",
        is_open: true,
        price_band: 2,
      },
      distance_km: 1.25,
      eta_minutes: 24,
      dishes: [
        {
          id: "D0001",
          restaurant_id: "R001",
          name: "Real menu dish",
          veg_type: "veg",
          jain_friendly: true,
          spice_level: 2,
          allergens: [],
          price: 120,
          prep_minutes: 18,
          rating: 4.4,
          distance_km: 1.25,
          eta_minutes: 24,
        },
      ],
    },
  ],
  estimate: { travel_speed_kmh: 15, method: "Haversine distance" },
  price_note: "Menu prices exclude fees.",
};

function renderState(state: RestaurantSearchState): string {
  return renderToStaticMarkup(
    createElement(RestaurantSearchResults, { state, onRetry: () => {} }),
  );
}

test("maps selected supported preferences to restaurant query parameters", () => {
  const url = buildRestaurantSearchUrl({
    city: "Bengaluru",
    cuisine: "South Indian",
    diet: "eggetarian",
    spiceCategory: "medium",
    allergens: ["peanut", "tree_nut"],
    budget: "150-300",
    customBudget: "",
  });
  const parsed = new URL(url, "http://localhost");

  assert.equal(parsed.pathname, "/api/restaurants");
  assert.equal(parsed.searchParams.get("city"), "Bengaluru");
  assert.equal(parsed.searchParams.get("cuisine"), "South Indian");
  assert.equal(parsed.searchParams.get("diet"), "eggetarian");
  assert.equal(parsed.searchParams.get("spice_category"), "medium");
  assert.deepEqual(parsed.searchParams.getAll("allergens"), [
    "peanut",
    "tree_nut",
  ]);
  assert.equal(parsed.searchParams.get("max_dish_price"), "300");
  assert.deepEqual([...parsed.searchParams.keys()].sort(), [
    "allergens",
    "allergens",
    "city",
    "cuisine",
    "diet",
    "max_dish_price",
    "spice_category",
  ]);
});

test("maps every named spice category to its supported numeric levels", () => {
  for (const category of SPICE_CATEGORY_VALUES) {
    const url = buildRestaurantSearchUrl({
      city: null,
      cuisine: null,
      diet: null,
      spiceCategory: category,
      allergens: [],
      budget: null,
      customBudget: "",
    });
    const params = new URL(url, "http://localhost").searchParams;

    assert.equal(params.get("spice_category"), category);
    assert.deepEqual(
      SPICE_CATEGORY_LEVELS[category],
      category === "mild"
        ? [0, 1, 2]
        : category === "medium"
          ? [3]
          : category === "spicy"
            ? [4]
            : [5],
    );
  }
});

test("maps bounded and custom budgets without inventing an open-ended cap", () => {
  for (const [budget, expected] of [
    ["under-150", "150"],
    ["300-500", "500"],
    ["500-plus", null],
    ["custom", "275.5"],
  ] as const) {
    const url = buildRestaurantSearchUrl({
      city: null,
      cuisine: null,
      diet: null,
      spiceCategory: null,
      allergens: [],
      budget,
      customBudget: budget === "custom" ? "275.5" : "",
    });
    assert.equal(
      new URL(url, "http://localhost").searchParams.get("max_dish_price"),
      expected,
    );
  }

  assert.throws(
    () =>
      buildRestaurantSearchUrl({
        city: null,
        cuisine: null,
        diet: null,
        spiceCategory: null,
        allergens: [],
        budget: "custom",
        customBudget: "",
      }),
    /valid custom maximum dish price/,
  );
});

test("renders loading, error, and empty search states", () => {
  assert.match(
    renderState({ status: "loading" }),
    /Searching the restaurant menu/,
  );
  assert.match(
    renderState({ status: "error", message: "The menu is unavailable." }),
    /role="alert"/,
  );
  assert.match(
    renderState({ status: "error", message: "The menu is unavailable." }),
    /The menu is unavailable/,
  );
  assert.match(
    renderState({ status: "empty", data: { ...result, restaurants: [] } }),
    /No dishes match those filters/,
  );
});

test("renders actual restaurant and matching dish data", () => {
  const markup = renderState({ status: "results", data: result });

  assert.match(markup, /A Real Restaurant/);
  assert.match(markup, /Real menu dish/);
  assert.match(markup, /Mild/);
  assert.match(markup, /level 2/);
  assert.match(markup, /₹120/);
  assert.match(markup, /Est\. delivery 24 min/);
  assert.match(markup, /4\.5 rating/);
  assert.match(markup, /Highest rated/);
  assert.match(markup, /Fastest delivery/);
  assert.match(markup, /Menu prices exclude fees/);
});

test("sorts restaurant matches by rating or estimated delivery time", () => {
  const [base] = result.restaurants;
  const highlyRated = {
    ...base,
    restaurant: { ...base.restaurant, id: "R002", rating: 4.9 },
    eta_minutes: 35,
  };
  const fastest = {
    ...base,
    restaurant: { ...base.restaurant, id: "R003", rating: 4.1 },
    eta_minutes: 18,
  };

  assert.deepEqual(
    sortRestaurantMatches([fastest, highlyRated], "rating").map(
      (match) => match.restaurant.id,
    ),
    ["R002", "R003"],
  );
  assert.deepEqual(
    sortRestaurantMatches([highlyRated, fastest], "eta").map(
      (match) => match.restaurant.id,
    ),
    ["R003", "R002"],
  );
});
