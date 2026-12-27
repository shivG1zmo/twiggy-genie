import "server-only";

import {
  ALLERGENS,
  DIET_PREFERENCES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietPreference,
  type Dish,
  type Restaurant,
  type RestaurantCity,
  type SpiceLevel,
  SPICE_CATEGORY_LEVELS,
  SPICE_CATEGORY_VALUES,
  SPICE_LEVELS,
} from "../types/catalog";
import type {
  DishWithEstimate,
  RestaurantWithMatches,
} from "../types/restaurant-search";
export type {
  DishWithEstimate,
  RestaurantWithMatches,
} from "../types/restaurant-search";
import {
  getDishes,
  getMenuByRestaurantId,
  getRestaurantById,
  getRestaurants,
} from "./catalog";

export const DEFAULT_SIMULATED_TRAVEL_SPEED_KMH = 15;
export const MENU_PRICE_NOTE =
  "Dish prices are menu prices only; fees and final order pricing are not included.";

const earthRadiusKm = 6371;
const allergenByNormalizedName = new Map<string, Allergen>(
  ALLERGENS.map((allergen) => [normalizeAllergen(allergen), allergen]),
);

export interface RestaurantFilters {
  city?: RestaurantCity;
  cuisine?: string;
  diet?: DietPreference;
  spiceLevel?: SpiceLevel;
  spiceLevels?: readonly SpiceLevel[];
  allergens?: readonly Allergen[];
  maxDishPrice?: number;
  minRestaurantRating?: number;
  minDishRating?: number;
  maxEtaMinutes?: number;
  userLatitude?: number;
  userLongitude?: number;
}

export class CommerceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommerceInputError";
  }
}

function normalizeAllergen(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "");
}

function parseNumber(
  params: URLSearchParams,
  name: string,
  options: { min?: number; max?: number } = {},
): number | undefined {
  const value = params.get(name);
  if (value === null) {
    return undefined;
  }

  const parsed = Number(value);
  if (
    value.trim() === "" ||
    !Number.isFinite(parsed) ||
    (options.min !== undefined && parsed < options.min) ||
    (options.max !== undefined && parsed > options.max)
  ) {
    const range =
      options.min !== undefined && options.max !== undefined
        ? `between ${options.min} and ${options.max}`
        : options.min !== undefined
          ? `at least ${options.min}`
          : `at most ${options.max}`;
    throw new CommerceInputError(`${name} must be a number ${range}.`);
  }

  return parsed;
}

export function parseRestaurantFilters(
  params: URLSearchParams,
): RestaurantFilters {
  const filters: RestaurantFilters = {};
  const city = params.get("city");
  if (city !== null) {
    const matchingCity = RESTAURANT_CITIES.find(
      (candidate) => candidate.toLowerCase() === city.trim().toLowerCase(),
    );
    if (!matchingCity) {
      throw new CommerceInputError(
        `city must be one of: ${RESTAURANT_CITIES.join(", ")}.`,
      );
    }
    filters.city = matchingCity;
  }

  const cuisine = params.get("cuisine")?.trim();
  if (cuisine) {
    filters.cuisine = cuisine;
  }

  const diet = params.get("diet");
  if (diet !== null) {
    const normalizedDiet = diet.trim().toLowerCase();
    const matchingDiet = DIET_PREFERENCES.find(
      (candidate) => candidate === normalizedDiet,
    );
    if (!matchingDiet) {
      throw new CommerceInputError(
        `diet must be one of: ${DIET_PREFERENCES.join(", ")}.`,
      );
    }
    filters.diet = matchingDiet;
  }

  const requestedSpiceLevel = parseNumber(params, "spice_level", {
    min: Math.min(...SPICE_LEVELS),
    max: Math.max(...SPICE_LEVELS),
  });
  if (requestedSpiceLevel !== undefined) {
    const spiceLevel = SPICE_LEVELS.find(
      (candidate) => candidate === requestedSpiceLevel,
    );
    if (spiceLevel === undefined) {
      throw new CommerceInputError(
        `spice_level must be one of: ${SPICE_LEVELS.join(", ")}.`,
      );
    }
    filters.spiceLevel = spiceLevel;
  }

  const requestedSpiceCategory = params.get("spice_category");
  if (requestedSpiceCategory !== null) {
    const spiceCategory = SPICE_CATEGORY_VALUES.find(
      (candidate) => candidate === requestedSpiceCategory,
    );
    if (spiceCategory === undefined) {
      throw new CommerceInputError(
        `spice_category must be one of: ${SPICE_CATEGORY_VALUES.join(", ")}.`,
      );
    }
    filters.spiceLevels = SPICE_CATEGORY_LEVELS[spiceCategory];
  }

  const requestedAllergens = params
    .getAll("allergens")
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
  if (requestedAllergens.length > 0) {
    filters.allergens = requestedAllergens.map((allergen) => {
      const match = allergenByNormalizedName.get(normalizeAllergen(allergen));
      if (!match) {
        throw new CommerceInputError(
          `Unsupported allergen "${allergen}". Supported values: ${ALLERGENS.join(", ")}.`,
        );
      }
      return match;
    });
  }

  filters.maxDishPrice = parseNumber(params, "max_dish_price", { min: 0 });
  filters.minRestaurantRating = parseNumber(
    params,
    "min_restaurant_rating",
    { min: 0, max: 5 },
  );
  filters.minDishRating = parseNumber(params, "min_dish_rating", {
    min: 0,
    max: 5,
  });
  filters.maxEtaMinutes = parseNumber(params, "max_eta_minutes", {
    min: 0,
  });

  const latitude = parseNumber(params, "user_lat", { min: -90, max: 90 });
  const longitude = parseNumber(params, "user_lng", { min: -180, max: 180 });
  if ((latitude === undefined) !== (longitude === undefined)) {
    throw new CommerceInputError(
      "user_lat and user_lng must be supplied together.",
    );
  }
  filters.userLatitude = latitude;
  filters.userLongitude = longitude;

  return filters;
}

export function calculateDistanceKm(
  from: Pick<Restaurant, "lat" | "lng">,
  to: { latitude: number; longitude: number },
): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDifference = toRadians(to.latitude - from.lat);
  const longitudeDifference = toRadians(to.longitude - from.lng);
  const fromLatitude = toRadians(from.lat);
  const toLatitude = toRadians(to.latitude);
  const haversine =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(fromLatitude) *
      Math.cos(toLatitude) *
      Math.sin(longitudeDifference / 2) ** 2;

  return (
    2 *
    earthRadiusKm *
    Math.asin(Math.sqrt(Math.min(1, haversine)))
  );
}

export function calculateEtaMinutes(
  distanceKm: number,
  prepMinutes: number,
  travelSpeedKmh = DEFAULT_SIMULATED_TRAVEL_SPEED_KMH,
): number {
  return prepMinutes + Math.ceil((distanceKm / travelSpeedKmh) * 60);
}

function getCityFallbackOrigins(): Map<
  RestaurantCity,
  { latitude: number; longitude: number }
> {
  const totals = new Map<
    RestaurantCity,
    { latitude: number; longitude: number; count: number }
  >();

  for (const restaurant of getRestaurants()) {
    const total = totals.get(restaurant.city) ?? {
      latitude: 0,
      longitude: 0,
      count: 0,
    };
    total.latitude += restaurant.lat;
    total.longitude += restaurant.lng;
    total.count += 1;
    totals.set(restaurant.city, total);
  }

  return new Map(
    [...totals].map(([city, total]) => [
      city,
      {
        latitude: total.latitude / total.count,
        longitude: total.longitude / total.count,
      },
    ]),
  );
}

function matchesDiet(dish: Dish, diet: DietPreference | undefined): boolean {
  switch (diet) {
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
    case "nonveg":
      return dish.veg_type === "nonveg";
    case undefined:
      return true;
    default:
      return false;
  }
}

function matchesCuisine(
  restaurant: Restaurant,
  dish: Dish,
  cuisine: string | undefined,
): boolean {
  if (!cuisine) {
    return true;
  }
  if (!restaurant.cuisine.toLowerCase().includes(cuisine.toLowerCase())) {
    return false;
  }

  // Dish records have no cuisine field; Biryani dishes are identifiable by name.
  return (
    restaurant.cuisine.toLowerCase() !== "biryani" ||
    dish.name.toLowerCase().includes("biryani")
  );
}

function matchesAllergens(
  dish: Dish,
  requestedAllergens: readonly Allergen[] | undefined,
): boolean {
  if (!requestedAllergens?.length) {
    return true;
  }

  const dishAllergens = new Set(dish.allergens.map(normalizeAllergen));
  return requestedAllergens.every(
    (allergen) => !dishAllergens.has(normalizeAllergen(allergen)),
  );
}

export function searchRestaurants(
  filters: RestaurantFilters = {},
): RestaurantWithMatches[] {
  const restaurants = getRestaurants();
  const dishes = getDishes();
  const fallbackOrigins = getCityFallbackOrigins();
  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const dish of dishes) {
    const menu = dishesByRestaurant.get(dish.restaurant_id) ?? [];
    menu.push(dish);
    dishesByRestaurant.set(dish.restaurant_id, menu);
  }

  const userLatitude = filters.userLatitude;
  const userLongitude = filters.userLongitude;
  const hasUserCoordinates =
    userLatitude !== undefined && userLongitude !== undefined;

  return restaurants.flatMap((restaurant) => {
    if (filters.city && restaurant.city !== filters.city) {
      return [];
    }
    if (
      filters.minRestaurantRating !== undefined &&
      restaurant.rating < filters.minRestaurantRating
    ) {
      return [];
    }

    const origin = hasUserCoordinates
      ? {
          latitude: userLatitude,
          longitude: userLongitude,
        }
      : fallbackOrigins.get(restaurant.city);
    if (!origin) {
      throw new Error(`No fallback coordinates for ${restaurant.city}`);
    }

    const distanceKm = calculateDistanceKm(restaurant, origin);
    const matchingDishes = (dishesByRestaurant.get(restaurant.id) ?? [])
      .filter(
        (dish) =>
          matchesCuisine(restaurant, dish, filters.cuisine) &&
          matchesDiet(dish, filters.diet) &&
          (filters.spiceLevel === undefined ||
            dish.spice_level === filters.spiceLevel) &&
          (filters.spiceLevels === undefined ||
            filters.spiceLevels.includes(dish.spice_level)) &&
          matchesAllergens(dish, filters.allergens) &&
          (filters.maxDishPrice === undefined ||
            dish.price <= filters.maxDishPrice) &&
          (filters.minDishRating === undefined ||
            dish.rating >= filters.minDishRating),
      )
      .map(
        (dish): DishWithEstimate => ({
          ...dish,
          distance_km: Number(distanceKm.toFixed(2)),
          eta_minutes: calculateEtaMinutes(distanceKm, dish.prep_minutes),
        }),
      )
      .filter(
        (dish) =>
          filters.maxEtaMinutes === undefined ||
          dish.eta_minutes <= filters.maxEtaMinutes,
      );

    if (matchingDishes.length === 0) {
      return [];
    }

    return [
      {
        restaurant,
        distance_km: Number(distanceKm.toFixed(2)),
        eta_minutes: Math.min(...matchingDishes.map((dish) => dish.eta_minutes)),
        dishes: matchingDishes,
      },
    ];
  });
}

export function getRestaurantMenu(restaurantId: string):
  | { restaurant: Restaurant; dishes: readonly Dish[] }
  | undefined {
  const restaurant = getRestaurantById(restaurantId);
  const dishes = getMenuByRestaurantId(restaurantId);
  if (!restaurant || !dishes) {
    return undefined;
  }

  return { restaurant, dishes };
}
