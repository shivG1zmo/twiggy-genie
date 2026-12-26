import {
  ALLERGENS,
  DIET_PREFERENCES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietPreference,
  type RestaurantCity,
} from "../types/catalog";

export interface EvaluationProfile {
  diet: DietPreference;
  allergens: Allergen[];
  city: RestaurantCity;
  budget: number;
}

export class EvaluationProfileValidationError extends Error {
  constructor() {
    super("Invalid profile.");
    this.name = "EvaluationProfileValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDietPreference(value: unknown): value is DietPreference {
  return (
    typeof value === "string" &&
    DIET_PREFERENCES.some((diet) => diet === value)
  );
}

function isRestaurantCity(value: unknown): value is RestaurantCity {
  return (
    typeof value === "string" &&
    RESTAURANT_CITIES.some((city) => city === value)
  );
}

function isAllergenArray(value: unknown): value is Allergen[] {
  return (
    Array.isArray(value) &&
    value.every(
      (allergen): allergen is Allergen =>
        typeof allergen === "string" &&
        ALLERGENS.some((knownAllergen) => knownAllergen === allergen),
    )
  );
}

export function parseEvaluationProfile(
  value: unknown,
): EvaluationProfile {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 4 ||
    !("diet" in value) ||
    !("allergens" in value) ||
    !("city" in value) ||
    !("budget" in value) ||
    !isDietPreference(value.diet) ||
    !isRestaurantCity(value.city) ||
    !isAllergenArray(value.allergens) ||
    typeof value.budget !== "number" ||
    !Number.isFinite(value.budget) ||
    value.budget < 0
  ) {
    throw new EvaluationProfileValidationError();
  }

  return {
    diet: value.diet,
    allergens: value.allergens,
    city: value.city,
    budget: value.budget,
  };
}
