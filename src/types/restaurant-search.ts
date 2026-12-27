import { SPICE_LEVELS, type Dish, type Restaurant } from "./catalog";

export interface DishWithEstimate extends Dish {
  distance_km: number;
  eta_minutes: number;
}

export interface RestaurantWithMatches {
  restaurant: Restaurant;
  distance_km: number;
  eta_minutes: number;
  dishes: DishWithEstimate[];
}

export interface RestaurantSearchResponse {
  restaurants: RestaurantWithMatches[];
  estimate: {
    travel_speed_kmh: number;
    method: string;
  };
  price_note: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDishWithEstimate(value: unknown): value is DishWithEstimate {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.veg_type === "string" &&
    typeof value.spice_level === "number" &&
    SPICE_LEVELS.some((level) => level === value.spice_level) &&
    typeof value.rating === "number" &&
    typeof value.price === "number" &&
    typeof value.eta_minutes === "number"
  );
}

function isRestaurantWithMatches(
  value: unknown,
): value is RestaurantWithMatches {
  if (!isRecord(value) || !isRecord(value.restaurant)) {
    return false;
  }

  return (
    typeof value.restaurant.id === "string" &&
    typeof value.restaurant.name === "string" &&
    typeof value.restaurant.description === "string" &&
    typeof value.restaurant.cuisine === "string" &&
    typeof value.restaurant.city === "string" &&
    typeof value.restaurant.rating === "number" &&
    typeof value.restaurant.is_open === "boolean" &&
    typeof value.distance_km === "number" &&
    typeof value.eta_minutes === "number" &&
    Array.isArray(value.dishes) &&
    value.dishes.every(isDishWithEstimate)
  );
}

export function isRestaurantSearchResponse(
  value: unknown,
): value is RestaurantSearchResponse {
  return (
    isRecord(value) &&
    Array.isArray(value.restaurants) &&
    value.restaurants.every(isRestaurantWithMatches) &&
    isRecord(value.estimate) &&
    typeof value.estimate.travel_speed_kmh === "number" &&
    typeof value.estimate.method === "string" &&
    typeof value.price_note === "string"
  );
}
