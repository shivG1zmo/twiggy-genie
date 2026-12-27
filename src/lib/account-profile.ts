import {
  ALLERGENS,
  DIET_TYPES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietType,
  type RestaurantCity,
} from "../types/catalog";

export interface AccountCredentials {
  email: string;
  password: string;
}

export interface SignupCredentials extends AccountCredentials {
  confirmPassword: string;
}

export interface AccountProfile {
  address: string;
  allergens: Allergen[];
  budget: number;
  city: RestaurantCity;
  diet: DietType;
}

export class AccountInputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountInputValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCredentials(value: unknown): AccountCredentials {
  if (
    !isRecord(value) ||
    typeof value.email !== "string" ||
    typeof value.password !== "string"
  ) {
    throw new AccountInputValidationError("Enter a valid email and password.");
  }

  const email = value.email.trim().toLowerCase();
  const password = value.password;
  if (
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 8 ||
    password.length > 128
  ) {
    throw new AccountInputValidationError(
      "Use a valid email and a password between 8 and 128 characters.",
    );
  }

  return { email, password };
}

export function parseLoginCredentials(value: unknown): AccountCredentials {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 2 ||
    !("email" in value) ||
    !("password" in value)
  ) {
    throw new AccountInputValidationError("Enter a valid email and password.");
  }

  return parseCredentials(value);
}

export function parseSignupCredentials(value: unknown): SignupCredentials {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    !("email" in value) ||
    !("password" in value) ||
    !("confirmPassword" in value) ||
    typeof value.confirmPassword !== "string"
  ) {
    throw new AccountInputValidationError("Complete all account fields.");
  }

  const credentials = parseCredentials(value);
  if (credentials.password !== value.confirmPassword) {
    throw new AccountInputValidationError("Passwords do not match.");
  }

  return { ...credentials, confirmPassword: value.confirmPassword };
}

export function parseAccountProfile(value: unknown): AccountProfile {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 5 ||
    !("address" in value) ||
    !("allergens" in value) ||
    !("budget" in value) ||
    !("city" in value) ||
    !("diet" in value)
  ) {
    throw new AccountInputValidationError("Complete every profile field.");
  }

  const address =
    typeof value.address === "string" ? value.address.trim() : "";
  const isDiet = (diet: unknown): diet is DietType =>
    typeof diet === "string" &&
    DIET_TYPES.some((candidate) => candidate === diet);
  const isCity = (city: unknown): city is RestaurantCity =>
    typeof city === "string" &&
    RESTAURANT_CITIES.some((candidate) => candidate === city);
  const isAllergen = (allergen: unknown): allergen is Allergen =>
    typeof allergen === "string" &&
    ALLERGENS.some((candidate) => candidate === allergen);

  if (
    address.length === 0 ||
    address.length > 500 ||
    !isDiet(value.diet) ||
    !isCity(value.city) ||
    !Array.isArray(value.allergens) ||
    !value.allergens.every(isAllergen) ||
    new Set(value.allergens).size !== value.allergens.length ||
    typeof value.budget !== "number" ||
    !Number.isFinite(value.budget) ||
    value.budget < 0
  ) {
    throw new AccountInputValidationError("Check your profile details.");
  }

  return {
    address,
    allergens: value.allergens,
    budget: value.budget,
    city: value.city,
    diet: value.diet,
  };
}
