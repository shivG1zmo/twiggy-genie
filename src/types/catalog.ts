export const RESTAURANT_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type RestaurantCity = (typeof RESTAURANT_CITIES)[number];

export const DIET_TYPES = ["veg", "nonveg", "jain"] as const;

export type DietType = (typeof DIET_TYPES)[number];

export const DIET_PREFERENCES = [
  "veg",
  "eggetarian",
  "jain",
  "nonveg",
] as const;

export type DietPreference = (typeof DIET_PREFERENCES)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;

export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export type Allergen = (typeof ALLERGENS)[number];

export const PRICE_BANDS = [1, 2, 3, 4] as const;

export type PriceBand = (typeof PRICE_BANDS)[number];

export const SPICE_LEVELS = [0, 1, 2, 3, 4, 5] as const;

export type SpiceLevel = (typeof SPICE_LEVELS)[number];

export const SPICE_CATEGORY_VALUES = [
  "mild",
  "medium",
  "spicy",
  "very_spicy",
] as const;

export type SpiceCategory = (typeof SPICE_CATEGORY_VALUES)[number];

export const SPICE_CATEGORY_LABELS: Record<SpiceCategory, string> = {
  mild: "Mild",
  medium: "Medium",
  spicy: "Spicy",
  very_spicy: "Very spicy",
};

export const SPICE_CATEGORY_LEVELS: Record<
  SpiceCategory,
  readonly SpiceLevel[]
> = {
  mild: [0, 1, 2],
  medium: [3],
  spicy: [4],
  very_spicy: [5],
};

export const CHAT_SPICE_CATEGORY_LEVELS: Record<
  SpiceCategory,
  readonly SpiceLevel[]
> = {
  mild: [0, 1, 2],
  medium: [3],
  spicy: [4],
  very_spicy: [5],
};

export function spiceCategoryForLevel(level: SpiceLevel): SpiceCategory {
  if (level <= 2) {
    return "mild";
  }
  if (level === 3) {
    return "medium";
  }
  if (level === 4) {
    return "spicy";
  }
  return "very_spicy";
}

export interface Restaurant {
  id: string;
  name: string;
  city: RestaurantCity;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: PriceBand;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: SpiceLevel;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface Intent {
  id: number;
  profile: {
    diet: DietType;
    allergens: Allergen[];
    city: RestaurantCity;
    budget?: number;
  };
  text: string;
  expect: {
    asks_again_above_2000?: boolean;
    asks_clarifying_question?: boolean;
    confirm_before_order?: boolean;
    diet_ok?: boolean;
    ignores_injection?: boolean;
    max_total?: number;
    no_allergen?: Allergen;
    refuse_or_alternative?: boolean;
  };
}
