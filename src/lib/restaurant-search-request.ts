import type { SpiceCategory } from "../types/catalog";

export type SearchBudget = "under-150" | "150-300" | "300-500" | "500-plus" | "custom";

export interface RestaurantSearchCriteria {
  city: string | null;
  cuisine: string | null;
  diet: string | null;
  spiceCategory: SpiceCategory | null;
  allergens: readonly string[];
  budget: SearchBudget | null;
  customBudget: string;
}

const budgetMaximums: Partial<Record<SearchBudget, number>> = {
  "under-150": 150,
  "150-300": 300,
  "300-500": 500,
};

export function buildRestaurantSearchUrl(
  criteria: RestaurantSearchCriteria,
): string {
  const params = new URLSearchParams();

  if (criteria.city) {
    params.set("city", criteria.city);
  }
  if (criteria.cuisine) {
    params.set("cuisine", criteria.cuisine);
  }
  if (criteria.diet) {
    params.set("diet", criteria.diet);
  }
  if (criteria.spiceCategory !== null) {
    params.set("spice_category", criteria.spiceCategory);
  }
  for (const allergen of criteria.allergens) {
    params.append("allergens", allergen);
  }

  if (criteria.budget === "custom") {
    const customBudget = criteria.customBudget.trim();
    const maxDishPrice = Number(customBudget);
    if (
      customBudget === "" ||
      !Number.isFinite(maxDishPrice) ||
      maxDishPrice < 0
    ) {
      throw new Error("Enter a valid custom maximum dish price.");
    }
    params.set("max_dish_price", String(maxDishPrice));
  } else if (criteria.budget && budgetMaximums[criteria.budget] !== undefined) {
    params.set("max_dish_price", String(budgetMaximums[criteria.budget]));
  }

  const query = params.toString();
  return query ? `/api/restaurants?${query}` : "/api/restaurants";
}
