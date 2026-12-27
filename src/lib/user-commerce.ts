import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  ALLERGENS,
  DIET_PREFERENCES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietPreference,
  type Dish,
  type RestaurantCity,
} from "../types/catalog";
import { getDishById, getRestaurantById } from "./catalog";

const MAX_DISH_QUANTITY = 99;

interface DatabaseError {
  code?: string;
  message: string;
}

interface DatabaseResult {
  data: unknown;
  error: DatabaseError | null;
}

interface QueryBuilder extends PromiseLike<DatabaseResult> {
  delete(): QueryBuilder;
  eq(column: string, value: string | number): QueryBuilder;
  insert(values: Record<string, unknown>): QueryBuilder;
  maybeSingle(): Promise<DatabaseResult>;
  single(): Promise<DatabaseResult>;
  select(columns?: string): QueryBuilder;
  update(values: Record<string, unknown>): QueryBuilder;
  upsert(
    values: Record<string, unknown>,
    options?: { onConflict?: string },
  ): QueryBuilder;
}

interface CommerceSupabaseClient {
  auth: {
    getUser(token: string): Promise<{
      data: { user: { id: string } | null };
      error: DatabaseError | null;
    }>;
  };
  from(table: string): QueryBuilder;
  rpc(
    functionName: string,
    args: Record<string, unknown>,
  ): Promise<DatabaseResult>;
}

type CommerceClientFactory = (
  url: string,
  publishableKey: string,
  accessToken: string,
) => CommerceSupabaseClient;

type AdminClientFactory = (
  url: string,
  secretKey: string,
) => CommerceSupabaseClient;

export interface UserCartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface UserCart {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: UserCartItem[];
  total: number;
}

export interface UserOrder {
  id: string;
  restaurant_id: string;
  status: OrderStatus;
  items: UserCartItem[];
  total: number;
  created_at: string;
  updated_at: string;
}

export type OrderStatus =
  | "placed"
  | "accepted"
  | "preparing"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export interface CommerceOperations {
  addToCart(dishId: string, quantity?: number): Promise<UserCart>;
  cancelOrder(orderId: string): Promise<UserOrder>;
  getCart(): Promise<UserCart | null>;
  getPreferences(): Promise<ProfilePreferences>;
  listOrders(): Promise<UserOrder[]>;
  placeOrder(confirmationId: string): Promise<UserOrder>;
  previewOrder(): Promise<{
    confirmationId: string;
    expiresAt: string;
    restaurant_id: string;
    items: UserCartItem[];
    total: number;
  }>;
  setCartQuantity(dishId: string, quantity: number): Promise<UserCart | null>;
}

export class CommerceOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommerceOperationError";
  }
}

export class CommerceAuthenticationError extends CommerceOperationError {
  constructor() {
    super("A valid Supabase bearer token is required.");
    this.name = "CommerceAuthenticationError";
  }
}

export class CommerceValidationError extends CommerceOperationError {
  constructor(message: string) {
    super(message);
    this.name = "CommerceValidationError";
  }
}

interface CartRow {
  id: string;
  restaurant_id: string;
}

interface CartItemRow {
  dish_id: string;
  quantity: number;
}

interface ProfileRow {
  diet: DietPreference;
  allergens: Allergen[];
  city: RestaurantCity;
  budget?: number;
}

export type ProfilePreferences = Pick<
  ProfileRow,
  "diet" | "allergens" | "city"
> & Pick<ProfileRow, "budget">;

export interface CommerceOperationOptions {
  adminClientFactory?: AdminClientFactory;
  clientFactory?: CommerceClientFactory;
  confirmationId?: () => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readCartRow(value: unknown): CartRow | null {
  if (value === null) {
    return null;
  }
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.restaurant_id !== "string"
  ) {
    throw new CommerceOperationError("Supabase returned an invalid cart.");
  }
  return { id: value.id, restaurant_id: value.restaurant_id };
}

function readCartItems(value: unknown): CartItemRow[] {
  if (!Array.isArray(value)) {
    throw new CommerceOperationError("Supabase returned invalid cart items.");
  }
  return value.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.dish_id !== "string" ||
      !Number.isInteger(item.quantity) ||
      typeof item.quantity !== "number" ||
      item.quantity < 1 ||
      item.quantity > MAX_DISH_QUANTITY
    ) {
      throw new CommerceOperationError("Supabase returned invalid cart items.");
    }
    return { dish_id: item.dish_id, quantity: item.quantity };
  });
}

function readProfile(value: unknown): ProfileRow {
  if (!isRecord(value) || typeof value.diet !== "string") {
    throw new CommerceOperationError("Supabase returned an invalid profile.");
  }
  const diet = DIET_PREFERENCES.find((candidate) => candidate === value.diet);
  const city =
    typeof value.city === "string"
      ? RESTAURANT_CITIES.find((candidate) => candidate === value.city)
      : undefined;
  if (!diet || !city || !Array.isArray(value.allergens)) {
    throw new CommerceOperationError("Supabase returned an invalid profile.");
  }
  const allergens = value.allergens.map((item) =>
    typeof item === "string"
      ? ALLERGENS.find((allergen) => allergen === item)
      : undefined,
  );
  if (allergens.some((allergen) => allergen === undefined)) {
    throw new CommerceOperationError("Supabase returned an invalid profile.");
  }
  if (
    value.budget !== undefined &&
    (typeof value.budget !== "number" ||
      !Number.isFinite(value.budget) ||
      value.budget < 0)
  ) {
    throw new CommerceOperationError("Supabase returned an invalid profile.");
  }
  return {
    diet,
    allergens: allergens.filter(
      (allergen): allergen is Allergen => allergen !== undefined,
    ),
    city,
    ...(typeof value.budget === "number" ? { budget: value.budget } : {}),
  };
}

function readOrder(value: unknown): UserOrder {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.restaurant_id !== "string" ||
    typeof value.status !== "string" ||
    !isOrderStatus(value.status) ||
    !Array.isArray(value.items) ||
    typeof value.total !== "number" ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string"
  ) {
    throw new CommerceOperationError("Supabase returned an invalid order.");
  }
  const items = value.items.map(readOrderItem);
  return {
    id: value.id,
    restaurant_id: value.restaurant_id,
    status: value.status,
    items,
    total: value.total,
    created_at: value.created_at,
    updated_at: value.updated_at,
  };
}

function readOrderItem(value: unknown): UserCartItem {
  if (
    !isRecord(value) ||
    typeof value.dish_id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.quantity !== "number" ||
    !Number.isInteger(value.quantity) ||
    typeof value.unit_price !== "number" ||
    typeof value.line_total !== "number"
  ) {
    throw new CommerceOperationError("Supabase returned invalid order items.");
  }
  return {
    dish_id: value.dish_id,
    name: value.name,
    quantity: value.quantity,
    unit_price: value.unit_price,
    line_total: value.line_total,
  };
}

function isOrderStatus(value: string): value is OrderStatus {
  return [
    "placed",
    "accepted",
    "preparing",
    "out_for_delivery",
    "delivered",
    "cancelled",
  ].includes(value);
}

function isDishAllowed(dish: Dish, profile: ProfileRow): boolean {
  const dietMatches =
    profile.diet === "veg"
      ? dish.veg_type === "veg"
      : profile.diet === "eggetarian"
        ? dish.veg_type === "veg" || dish.veg_type === "egg"
        : profile.diet === "jain"
          ? dish.veg_type === "veg" && dish.jain_friendly
          : dish.veg_type === "nonveg";

  return (
    dietMatches &&
    !dish.allergens.some((allergen) => profile.allergens.includes(allergen))
  );
}

function createDefaultClient(
  url: string,
  publishableKey: string,
  accessToken: string,
): CommerceSupabaseClient {
  return createClient(url, publishableKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  }) as unknown as CommerceSupabaseClient;
}

function createDefaultAdminClient(
  url: string,
  secretKey: string,
): CommerceSupabaseClient {
  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
    global: { fetch: createApiKeyOnlyFetch(secretKey) },
  }) as unknown as CommerceSupabaseClient;
}

function createApiKeyOnlyFetch(apiKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") === `Bearer ${apiKey}`) {
      headers.delete("Authorization");
    }
    return fetch(input, { ...init, headers });
  };
}

function throwDatabaseError(result: DatabaseResult): void {
  if (result.error) {
    throw new CommerceOperationError("Supabase commerce operation failed.");
  }
}

function tokenDigest(confirmationId: string): string {
  return createHash("sha256").update(confirmationId).digest("hex");
}

export async function createUserCommerceOperations(
  bearerToken: string,
  options: CommerceOperationOptions = {},
): Promise<CommerceOperations> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const clientFactory = options.clientFactory ?? createDefaultClient;
  const adminClientFactory =
    options.adminClientFactory ?? createDefaultAdminClient;
  if (
    typeof bearerToken !== "string" ||
    bearerToken.trim() === "" ||
    ((!supabaseUrl || !publishableKey) && !options.clientFactory) ||
    ((!supabaseUrl || !secretKey) && !options.adminClientFactory)
  ) {
    throw new CommerceAuthenticationError();
  }

  const client = clientFactory(
    supabaseUrl ?? "",
    publishableKey ?? "",
    bearerToken,
  );
  const adminClient = adminClientFactory(supabaseUrl ?? "", secretKey ?? "");
  const { data: authData, error: authError } =
    await client.auth.getUser(bearerToken);
  if (authError || !authData?.user?.id) {
    throw new CommerceAuthenticationError();
  }
  const userId = authData.user.id;

  async function getProfile(): Promise<ProfileRow> {
    const result = await client
      .from("profiles")
      .select("diet, allergens, city, budget")
      .eq("id", userId)
      .single();
    throwDatabaseError(result);
    return readProfile(result.data);
  }

  async function findCart(): Promise<CartRow | null> {
    const result = await client
      .from("carts")
      .select("id, restaurant_id")
      .eq("user_id", userId)
      .maybeSingle();
    throwDatabaseError(result);
    return readCartRow(result.data);
  }

  async function getCartItems(cartId: string): Promise<CartItemRow[]> {
    const result = await client
      .from("cart_items")
      .select("dish_id, quantity")
      .eq("cart_id", cartId);
    throwDatabaseError(result);
    return readCartItems(result.data);
  }

  function formatCart(
    cart: CartRow,
    cartItems: CartItemRow[],
  ): UserCart {
    const restaurant = getRestaurantById(cart.restaurant_id);
    if (!restaurant) {
      throw new CommerceOperationError("Cart restaurant is not in the catalog.");
    }
    const items = cartItems.map(({ dish_id, quantity }) => {
      const dish = getDishById(dish_id);
      if (!dish || dish.restaurant_id !== cart.restaurant_id) {
        throw new CommerceOperationError("Cart contains an invalid dish.");
      }
      return formatDishItem(dish, quantity);
    });
    return {
      id: cart.id,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      items,
      total: items.reduce((sum, item) => sum + item.line_total, 0),
    };
  }

  async function loadCart(): Promise<{
    cart: CartRow;
    items: CartItemRow[];
  } | null> {
    const cart = await findCart();
    if (!cart) {
      return null;
    }
    return { cart, items: await getCartItems(cart.id) };
  }

  async function validateDish(dish: Dish): Promise<void> {
    const restaurant = getRestaurantById(dish.restaurant_id);
    if (!restaurant || !restaurant.is_open) {
      throw new CommerceValidationError(
        "This restaurant is closed and cannot accept orders.",
      );
    }
    const profile = await getProfile();
    if (!isDishAllowed(dish, profile)) {
      throw new CommerceValidationError(
        "This dish does not match the profile's diet or allergen restrictions.",
      );
    }
  }

  async function setQuantity(
    dishId: string,
    quantity: number,
    increment: boolean,
  ): Promise<UserCart | null> {
    if (
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > MAX_DISH_QUANTITY
    ) {
      throw new CommerceValidationError(
        `Quantity must be an integer from 0 to ${MAX_DISH_QUANTITY}.`,
      );
    }
    const dish = getDishById(dishId);
    if (!dish) {
      throw new CommerceValidationError("Dish was not found.");
    }
    const existing = await loadCart();
    const existingItem = existing?.items.find(
      (item) => item.dish_id === dishId,
    );
    const resolvedQuantity = increment
      ? quantity + (existingItem?.quantity ?? 0)
      : quantity;
    if (resolvedQuantity > MAX_DISH_QUANTITY) {
      throw new CommerceValidationError(
        `Quantity must not exceed ${MAX_DISH_QUANTITY}.`,
      );
    }

    if (resolvedQuantity === 0) {
      if (!existing) {
        return null;
      }
      const deleted = await client
        .from("cart_items")
        .delete()
        .eq("cart_id", existing.cart.id)
        .eq("dish_id", dishId);
      throwDatabaseError(deleted);
      return formatCart(existing.cart, await getCartItems(existing.cart.id));
    }

    await validateDish(dish);
    let cart = existing?.cart ?? null;
    if (cart && cart.restaurant_id !== dish.restaurant_id) {
      if (existing && existing.items.length > 0) {
        throw new CommerceValidationError(
          "A cart can contain dishes from only one restaurant.",
        );
      }
      const updateCart = await client
        .from("carts")
        .update({ restaurant_id: dish.restaurant_id })
        .eq("id", cart.id)
        .eq("user_id", userId)
        .select("id, restaurant_id")
        .single();
      throwDatabaseError(updateCart);
      cart = readCartRow(updateCart.data);
    }
    if (!cart) {
      const insertedCart = await client
        .from("carts")
        .insert({ user_id: userId, restaurant_id: dish.restaurant_id })
        .select("id, restaurant_id")
        .single();
      throwDatabaseError(insertedCart);
      cart = readCartRow(insertedCart.data);
    }
    if (!cart) {
      throw new CommerceOperationError("Supabase did not return the cart.");
    }

    const upserted = await client
      .from("cart_items")
      .upsert(
        {
          cart_id: cart.id,
          dish_id: dishId,
          quantity: resolvedQuantity,
        },
        { onConflict: "cart_id,dish_id" },
      );
    throwDatabaseError(upserted);
    return formatCart(cart, await getCartItems(cart.id));
  }

  return {
    async getCart() {
      const loaded = await loadCart();
      return loaded ? formatCart(loaded.cart, loaded.items) : null;
    },
    async getPreferences() {
      return getProfile();
    },
    async addToCart(dishId, quantity = 1) {
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new CommerceValidationError(
          "Added quantity must be a positive integer.",
        );
      }
      const cart = await setQuantity(dishId, quantity, true);
      if (!cart) {
        throw new CommerceOperationError("Cart update returned no cart.");
      }
      return cart;
    },
    setCartQuantity(dishId, quantity) {
      return setQuantity(dishId, quantity, false);
    },
    async previewOrder() {
      const loaded = await loadCart();
      if (!loaded || loaded.items.length === 0) {
        throw new CommerceValidationError("Cannot preview an empty cart.");
      }
      const restaurant = getRestaurantById(loaded.cart.restaurant_id);
      if (!restaurant || !restaurant.is_open) {
        throw new CommerceValidationError(
          "This restaurant is closed and cannot accept orders.",
        );
      }
      const profile = await getProfile();
      const items = loaded.items.map(({ dish_id, quantity }) => {
        const dish = getDishById(dish_id);
        if (!dish || dish.restaurant_id !== loaded.cart.restaurant_id) {
          throw new CommerceValidationError(
            "Cart contains a dish that is not on this restaurant's menu.",
          );
        }
        if (!isDishAllowed(dish, profile)) {
          throw new CommerceValidationError(
            "Cart contains a dish that violates the profile's diet or allergen restrictions.",
          );
        }
        return formatDishItem(dish, quantity);
      });
      const confirmationId =
        options.confirmationId?.() ?? randomBytes(32).toString("base64url");
      const snapshot = {
        restaurant_id: loaded.cart.restaurant_id,
        items: loaded.items
          .map(({ dish_id, quantity }) => ({ dish_id, quantity }))
          .sort((left, right) => left.dish_id.localeCompare(right.dish_id)),
      };
      const issued = await adminClient.rpc("issue_order_confirmation", {
        p_user_id: userId,
        p_token_hash: tokenDigest(confirmationId),
        p_cart_id: loaded.cart.id,
        p_cart_snapshot: snapshot,
        p_order_items: items,
        p_total: items.reduce((sum, item) => sum + item.line_total, 0),
      });
      throwDatabaseError(issued);
      if (!isRecord(issued.data) || typeof issued.data.expires_at !== "string") {
        throw new CommerceOperationError(
          "Supabase returned an invalid confirmation.",
        );
      }
      return {
        confirmationId,
        expiresAt: issued.data.expires_at,
        restaurant_id: restaurant.id,
        items,
        total: items.reduce((sum, item) => sum + item.line_total, 0),
      };
    },
    async placeOrder(confirmationId) {
      if (
        typeof confirmationId !== "string" ||
        confirmationId.length < 20 ||
        confirmationId.length > 128
      ) {
        throw new CommerceValidationError("Invalid confirmation ID.");
      }
      const loaded = await loadCart();
      if (!loaded || loaded.items.length === 0) {
        throw new CommerceValidationError(
          "The confirmed cart is no longer available.",
        );
      }
      const restaurant = getRestaurantById(loaded.cart.restaurant_id);
      if (!restaurant || !restaurant.is_open) {
        throw new CommerceValidationError(
          "This restaurant is closed and cannot accept orders.",
        );
      }
      const profile = await getProfile();
      for (const item of loaded.items) {
        const dish = getDishById(item.dish_id);
        if (!dish || dish.restaurant_id !== loaded.cart.restaurant_id) {
          throw new CommerceValidationError(
            "Cart contains a dish that is not on this restaurant's menu.",
          );
        }
        if (!isDishAllowed(dish, profile)) {
          throw new CommerceValidationError(
            "Cart contains a dish that violates the profile's diet or allergen restrictions.",
          );
        }
      }
      const result = await adminClient.rpc("place_confirmed_order", {
        p_user_id: userId,
        p_token_hash: tokenDigest(confirmationId),
      });
      if (result.error) {
        if (result.error.code === "P0001") {
          throw new CommerceValidationError(
            "Confirmation ID is invalid, expired, already used, or the cart changed.",
          );
        }
        throw new CommerceOperationError("Supabase commerce operation failed.");
      }
      return readOrder(result.data);
    },
    async listOrders() {
      const simulation = await adminClient.rpc(
        "simulate_user_order_progress",
        { p_user_id: userId },
      );
      throwDatabaseError(simulation);

      const result = await client
        .from("orders")
        .select(
          "id, restaurant_id, status, items, total, created_at, updated_at",
        )
        .eq("user_id", userId);
      throwDatabaseError(result);
      if (!Array.isArray(result.data)) {
        throw new CommerceOperationError("Supabase returned invalid orders.");
      }
      return result.data.map(readOrder);
    },
    async cancelOrder(orderId) {
      if (typeof orderId !== "string" || orderId.trim() === "") {
        throw new CommerceValidationError("Order ID is required.");
      }
      const result = await adminClient.rpc("cancel_user_order", {
        p_user_id: userId,
        p_order_id: orderId,
      });
      if (result.error) {
        if (result.error.code === "P0001") {
          throw new CommerceValidationError(
            "This order cannot be cancelled in its current status.",
          );
        }
        throw new CommerceOperationError("Supabase commerce operation failed.");
      }
      return readOrder(result.data);
    },
  };
}

function formatDishItem(dish: Dish, quantity: number): UserCartItem {
  return {
    dish_id: dish.id,
    name: dish.name,
    quantity,
    unit_price: dish.price,
    line_total: dish.price * quantity,
  };
}
