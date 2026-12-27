import "server-only";

import * as z from "zod/v4";
import {
  ALLERGENS,
  RESTAURANT_CITIES,
  SPICE_CATEGORY_LABELS,
  type Allergen,
  type DietPreference,
  type SpiceCategory,
  type SpiceLevel,
  spiceCategoryForLevel,
} from "../types/catalog";
import {
  getDishById,
  getDishes,
  getRestaurantById,
  getRestaurants,
} from "./catalog";
import {
  CommerceAuthenticationError,
  CommerceOperationError,
  CommerceValidationError,
  createUserCommerceOperations,
  type CommerceOperations,
  type ProfilePreferences,
  type UserCart,
  type UserOrder,
} from "./user-commerce";
import { searchRestaurants } from "./commerce";

const chatOrderingRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suggestions") }).strict(),
  z.object({ action: z.literal("checkout_preview") }).strict(),
  z
    .object({
      action: z.literal("place_order"),
      confirmationId: z.string().min(20).max(128),
    })
    .strict(),
  z.object({ action: z.literal("order_history") }).strict(),
  z
    .object({
      action: z.literal("message"),
      message: z.string().trim().min(1).max(1_000),
    })
    .strict(),
  z
    .object({
      action: z.literal("select"),
      dish_id: z.string().trim().min(1).max(100),
      message: z.string().trim().min(1).max(1_000),
    })
    .strict(),
]);

type ChatOrderingOption = {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  price: number;
  dish_rating: number;
  restaurant_rating: number;
  spice_level: SpiceLevel;
  spice_label: string;
};

type OperationsFactory = (token: string) => Promise<CommerceOperations>;

type RequestFilters = {
  city?: (typeof RESTAURANT_CITIES)[number];
  maxDishPrice?: number;
  spiceCategory?: SpiceCategory;
  requestDiet?: DietPreference;
  jainOnly?: boolean;
  allergens: Allergen[];
  restaurantId?: string;
  cuisine?: string;
  terms: string[];
  dishPhrase: string;
};

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

function cartForClient(cart: UserCart | null) {
  return cart
    ? {
        restaurant_name: cart.restaurant_name,
        items: cart.items,
        total: cart.total,
      }
    : null;
}

function orderForClient(order: UserOrder) {
  return {
    ...order,
    restaurant_name:
      getRestaurantById(order.restaurant_id)?.name ?? order.restaurant_id,
  };
}

function etaForPreview(
  restaurantId: string,
  items: UserCart["items"],
): number {
  const restaurant = getRestaurantById(restaurantId);
  if (!restaurant) {
    throw new CommerceOperationError("Order restaurant is not in the catalog.");
  }

  const match = searchRestaurants({ city: restaurant.city }).find(
    (candidate) => candidate.restaurant.id === restaurantId,
  );
  const etaMinutes = items.map((item) =>
    match?.dishes.find((dish) => dish.id === item.dish_id)?.eta_minutes,
  );
  if (etaMinutes.length === 0 || etaMinutes.some((eta) => eta === undefined)) {
    throw new CommerceOperationError(
      "Delivery estimates are unavailable for this order.",
    );
  }
  return Math.max(
    ...etaMinutes.filter((eta): eta is number => eta !== undefined),
  );
}

function optionFor(
  restaurant: { id: string; name: string; rating: number },
  dish: {
    id: string;
    name: string;
    price: number;
    rating: number;
    spice_level: SpiceLevel;
  },
): ChatOrderingOption {
  const spiceCategory = spiceCategoryForLevel(dish.spice_level);
  return {
    dish_id: dish.id,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    dish_name: dish.name,
    price: dish.price,
    dish_rating: dish.rating,
    restaurant_rating: restaurant.rating,
    spice_level: dish.spice_level,
    spice_label: SPICE_CATEGORY_LABELS[spiceCategory],
  };
}

function compareOptions(
  left: ChatOrderingOption,
  right: ChatOrderingOption,
): number {
  return (
    right.dish_rating - left.dish_rating ||
    right.restaurant_rating - left.restaurant_rating ||
    left.restaurant_name.localeCompare(right.restaurant_name) ||
    left.dish_name.localeCompare(right.dish_name) ||
    left.dish_id.localeCompare(right.dish_id)
  );
}

function minimumDefined(
  first: number | undefined,
  second: number | undefined,
): number | undefined {
  if (first === undefined) {
    return second;
  }
  if (second === undefined) {
    return first;
  }
  return Math.min(first, second);
}

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const ignoredRequestWords = new Set([
  "a",
  "an",
  "and",
  "at",
  "best",
  "can",
  "cheap",
  "cheaper",
  "craving",
  "dish",
  "dishes",
  "do",
  "eat",
  "food",
  "for",
  "find",
  "from",
  "get",
  "good",
  "have",
  "hello",
  "hey",
  "hot",
  "i",
  "in",
  "is",
  "it",
  "looking",
  "lunch",
  "me",
  "meal",
  "meals",
  "menu",
  "more",
  "my",
  "of",
  "only",
  "option",
  "options",
  "please",
  "recommend",
  "restaurant",
  "restaurants",
  "rs",
  "rupee",
  "rupees",
  "search",
  "show",
  "some",
  "something",
  "spice",
  "spicy",
  "suggest",
  "suggestion",
  "suggestions",
  "the",
  "today",
  "try",
  "under",
  "up",
  "want",
  "what",
  "with",
  "within",
  "would",
  "₹",
]);

function requestedPrice(message: string): number | undefined {
  const strict = message.match(
    /\b(?:under|below|less than|cheaper than)\s*(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)/i,
  );
  const inclusive = message.match(
    /\b(?:up to|upto|at most|within|max(?:imum)?(?:\s+(?:price|budget))?)\s*(?:₹|rs\.?\s*)?(\d+(?:\.\d+)?)/i,
  );
  const match = strict ?? inclusive;
  if (!match) {
    return undefined;
  }
  const amount = Number(match[1]);
  return strict ? Math.max(0, Math.ceil(amount) - 1) : amount;
}

function requestedSpiceCategory(
  message: string,
): SpiceCategory | undefined {
  if (/\b(?:very|extra)\s+(?:spicy|hot)\b/i.test(message)) {
    return "very_spicy";
  }
  if (/\b(?:mild|not too spicy|not spicy|non spicy)\b/i.test(message)) {
    return "mild";
  }
  if (/\bmedium(?:\s+spicy)?\b/i.test(message)) {
    return "medium";
  }
  if (/\b(?:spicy|hot)\b/i.test(message)) {
    return "spicy";
  }
  return undefined;
}

function requestedDiet(message: string): {
  requestDiet?: DietPreference;
  jainOnly: boolean;
} {
  if (/\bjain\b/i.test(message)) {
    return { requestDiet: "jain", jainOnly: true };
  }
  if (/\b(?:non[\s-]?veg(?:etarian)?|meat)\b/i.test(message)) {
    return { requestDiet: "nonveg", jainOnly: false };
  }
  if (/\b(?:vegetarian|veg)\b/i.test(message)) {
    return { requestDiet: "veg", jainOnly: false };
  }
  if (/\beggetarian\b/i.test(message)) {
    return { requestDiet: "eggetarian", jainOnly: false };
  }
  return { jainOnly: false };
}

function requestedAllergens(message: string): Allergen[] {
  const aliases: Record<Allergen, string[]> = {
    dairy: ["dairy", "milk"],
    egg: ["egg"],
    gluten: ["gluten"],
    peanut: ["peanut"],
    shellfish: ["shellfish"],
    soy: ["soy"],
    tree_nut: ["tree nut", "tree nuts"],
  };
  return ALLERGENS.filter((allergen) =>
    aliases[allergen].some((name) =>
      new RegExp(
        `\\b(?:without|no|avoid|free of)\\s+${name.replace(" ", "\\s+")}\\b`,
        "i",
      ).test(message),
    ),
  );
}

function parseRequestFilters(message: string): RequestFilters {
  const normalized = normalize(message);
  const city = RESTAURANT_CITIES.find((candidate) =>
    normalized.includes(normalize(candidate)),
  );
  const restaurant = getRestaurantByText(message);
  const cuisine = [
    ...new Set(getRestaurants().map(({ cuisine: value }) => value)),
  ].find((value) => normalized.includes(` ${normalize(value)} `));
  let remaining = message;
  if (restaurant) {
    remaining = remaining.replace(
      new RegExp(restaurant.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
      " ",
    );
  }
  if (city) {
    remaining = remaining.replace(
      new RegExp(city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
      " ",
    );
  }
  if (cuisine) {
    remaining = remaining.replace(
      new RegExp(cuisine.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
      " ",
    );
  }
  const terms = normalize(
    remaining
      .replace(
        /\b(?:under|below|less than|cheaper than|up to|upto|at most|within|max(?:imum)?(?: price| budget)?)\s*(?:₹|rs\.?\s*)?\d*(?:\.\d+)?/gi,
        " ",
      )
      .replace(/(?:₹|rs\.?)\s*\d+(?:\.\d+)?/gi, " ")
      .replace(/\b(?:very|extra)\s+(?:spicy|hot)\b/gi, " ")
      .replace(/\b(?:not too spicy|not spicy|non spicy|spicy|mild|medium|hot)\b/gi, " ")
      .replace(/\b(?:without|no|avoid|free of)\s+(?:tree nuts?|dairy|milk|egg|gluten|peanuts?|shellfish|soy)\b/gi, " ")
      .replace(/\b(?:vegetarian|veg|non[\s-]?veg(?:etarian)?|eggetarian|jain)\b/gi, " ")
      .replace(/\b(?:add|put|include|choose|select|take|have|order|find|show|recommend|suggest|search|craving|crave|want|looking|can i get)\b/gi, " ")
      .replace(/\b(?:to|in|into|my|cart|basket|please|from|the|a|an|some|something|me|today|for|dish|dishes|food|menu|restaurant|restaurants|under|price|budget|up|within|at|most|less|than|below|cheaper|maximum|max)\b/gi, " "),
  )
    .split(" ")
    .filter((word) => word && !ignoredRequestWords.has(word));
  const diet = requestedDiet(message);
  return {
    city,
    maxDishPrice: requestedPrice(message),
    spiceCategory: requestedSpiceCategory(message),
    requestDiet: diet.requestDiet,
    jainOnly: diet.jainOnly,
    allergens: requestedAllergens(message),
    restaurantId: restaurant?.id,
    cuisine,
    terms,
    dishPhrase: terms.join(" "),
  };
}

function getRestaurantByText(message: string) {
  const normalized = ` ${normalize(message)} `;
  return getRestaurants().find((restaurant) =>
    normalized.includes(` ${normalize(restaurant.name)} `),
  );
}

function hasExplicitAddIntent(message: string): boolean {
  const negated =
    /\b(?:don't|don’t|do not|never|not)\b.{0,40}\b(?:add|put|include)\b/i.test(
      message,
    );
  return /\b(?:add|put|include)\b/i.test(message) && !negated;
}

function isOrderingRequest(message: string): boolean {
  if (hasExplicitAddIntent(message)) {
    return true;
  }
  if (
    /\b(?:cart|basket|checkout|cancel(?:lation)?|order status|order history|track (?:my )?orders?|my orders?|view orders?)\b/i.test(
      message,
    )
  ) {
    return false;
  }
  if (
    /\b(?:find|search|show|recommend|suggest|crave|craving|want|looking for|can i get|what can i eat|try|spicy|mild|medium|under|below|budget|₹|rs\.?)\b/i.test(
      message,
    )
  ) {
    return true;
  }
  const normalized = ` ${normalize(message)} `;
  return (
    getDishes().some((dish) =>
      normalized.includes(` ${normalize(dish.name)} `),
    ) ||
    getRestaurants().some((restaurant) =>
      normalized.includes(` ${normalize(restaurant.name)} `),
    )
  );
}

function matchesRequestedDiet(
  option: ChatOrderingOption,
  filters: RequestFilters,
): boolean {
  const dish = getDishById(option.dish_id);
  if (!dish) {
    return false;
  }
  if (filters.jainOnly && !(dish.veg_type === "veg" && dish.jain_friendly)) {
    return false;
  }
  if (filters.requestDiet === "veg" && dish.veg_type !== "veg") {
    return false;
  }
  if (
    filters.requestDiet === "eggetarian" &&
    dish.veg_type === "nonveg"
  ) {
    return false;
  }
  if (filters.requestDiet === "nonveg" && dish.veg_type !== "nonveg") {
    return false;
  }
  if (
    filters.spiceCategory &&
    !(
      filters.spiceCategory === "mild"
        ? dish.spice_level <= 2
        : filters.spiceCategory === "medium"
          ? dish.spice_level === 3
          : filters.spiceCategory === "spicy"
            ? dish.spice_level === 4
            : dish.spice_level === 5
    )
  ) {
    return false;
  }
  if (filters.allergens.some((allergen) => dish.allergens.includes(allergen))) {
    return false;
  }
  return true;
}

function matchingOptions(
  preferences: ProfilePreferences,
  message: string,
): ChatOrderingOption[] {
  const filters = parseRequestFilters(message);
  const maxDishPrice = minimumDefined(
    preferences.budget,
    filters.maxDishPrice,
  );
  const options = searchRestaurants({
    city: filters.city ?? preferences.city,
    cuisine: filters.cuisine,
    diet: preferences.diet,
    allergens: [...new Set([...preferences.allergens, ...filters.allergens])],
    maxDishPrice,
  }).flatMap(({ restaurant, dishes }) => {
    if (
      !restaurant.is_open ||
      (filters.restaurantId !== undefined &&
        restaurant.id !== filters.restaurantId)
    ) {
      return [];
    }
    return dishes
      .filter((dish) => {
        const option = optionFor(restaurant, dish);
        const searchableText = normalize(dish.name);
        return (
          filters.terms.every((term) =>
            searchableText.split(" ").some((word) => word.startsWith(term)),
          ) && matchesRequestedDiet(option, filters)
        );
      })
      .map((dish) => optionFor(restaurant, dish));
  });
  const sortedOptions = options.sort(compareOptions);
  if (hasExplicitAddIntent(message) && filters.dishPhrase) {
    const exactDishOptions = sortedOptions.filter(
      (option) => normalize(option.dish_name) === filters.dishPhrase,
    );
    if (exactDishOptions.length > 0) {
      return exactDishOptions;
    }
  }
  return sortedOptions;
}

function orderRecommendations(
  options: ChatOrderingOption[],
  orders: readonly UserOrder[],
): ChatOrderingOption[] {
  const orderedDishIds = new Map<string, number>();
  [...orders]
    .filter((order) => order.status !== "cancelled")
    .sort(
      (left, right) =>
        Date.parse(right.created_at) - Date.parse(left.created_at),
    )
    .forEach((order) => {
      for (const item of order.items) {
        if (!orderedDishIds.has(item.dish_id)) {
          orderedDishIds.set(item.dish_id, orderedDishIds.size);
        }
      }
    });
  return [...options].sort((left, right) => {
    const leftOrder = orderedDishIds.get(left.dish_id);
    const rightOrder = orderedDishIds.get(right.dish_id);
    if (leftOrder !== undefined || rightOrder !== undefined) {
      if (leftOrder === undefined) {
        return 1;
      }
      if (rightOrder === undefined) {
        return -1;
      }
      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }
    }
    return compareOptions(left, right);
  });
}

function suggestionMessage(historyAvailable: boolean): string {
  return historyAvailable
    ? "A few ideas based on your profile and past orders. Choose one to explore; nothing is added yet."
    : "A few ideas based on your profile and the menu. Choose one to explore; nothing is added yet.";
}

export function createChatOrderingPostHandler(
  operationsFactory: OperationsFactory = createUserCommerceOperations,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const token = request.headers
      .get("authorization")
      ?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!token) {
      return jsonError("A valid Supabase bearer token is required.", 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonError("The chat request is invalid.", 400);
    }
    const parsed = chatOrderingRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError("The chat request is invalid.", 400);
    }

    let operations: CommerceOperations;
    try {
      operations = await operationsFactory(token);
    } catch (error) {
      if (error instanceof CommerceAuthenticationError) {
        return jsonError("A valid Supabase bearer token is required.", 401);
      }
      throw error;
    }

    try {
      if (parsed.data.action === "checkout_preview") {
        const preview = await operations.previewOrder();
        const restaurant = getRestaurantById(preview.restaurant_id);
        if (!restaurant) {
          throw new CommerceOperationError(
            "Order restaurant is not in the catalog.",
          );
        }
        return Response.json({
          kind: "checkout_preview",
          preview: {
            ...preview,
            restaurant_name: restaurant.name,
            eta_minutes: etaForPreview(preview.restaurant_id, preview.items),
            eta_note:
              "Approximate estimate using restaurant prep time and the city-level distance origin.",
          },
        });
      }

      if (parsed.data.action === "place_order") {
        const order = await operations.placeOrder(
          parsed.data.confirmationId,
        );
        return Response.json({
          kind: "order_placed",
          order: orderForClient(order),
        });
      }

      if (parsed.data.action === "order_history") {
        const orders = await operations.listOrders();
        return Response.json({
          kind: "order_history",
          orders: [...orders]
            .sort(
              (left, right) =>
                Date.parse(right.created_at) - Date.parse(left.created_at),
            )
            .map(orderForClient),
        });
      }

      const preferences = await operations.getPreferences();
      if (parsed.data.action === "select") {
        const selectedDishId = parsed.data.dish_id;
        const selectionMessage = parsed.data.message;
        const eligibleOptions = isOrderingRequest(selectionMessage)
          ? matchingOptions(preferences, selectionMessage).slice(0, 3)
          : [];
        if (
          !eligibleOptions.some(
            (option) => option.dish_id === selectedDishId,
          )
        ) {
          return jsonError(
            "That dish is no longer one of the matching choices.",
            400,
          );
        }
        const dish = getDishById(selectedDishId);
        const restaurant = dish
          ? getRestaurantById(dish.restaurant_id)
          : undefined;
        if (!dish || !restaurant || !restaurant.is_open) {
          return jsonError("That dish is no longer available to add.", 400);
        }
        const cart = await operations.addToCart(dish.id);
        return Response.json({
          handled: true,
          kind: "added",
          message: `Added ${dish.name} from ${restaurant.name} to your cart.`,
          option: optionFor(restaurant, dish),
          cart: cartForClient(cart),
        });
      }

      if (parsed.data.action === "suggestions") {
        const options = matchingOptions(preferences, "");
        let orders: UserOrder[] = [];
        let historyAvailable = true;
        try {
          orders = await operations.listOrders();
        } catch (error) {
          if (error instanceof CommerceAuthenticationError) {
            throw error;
          }
          if (!(error instanceof CommerceOperationError)) {
            throw error;
          }
          historyAvailable = false;
        }
        const suggestions = orderRecommendations(options, orders).slice(0, 3);
        return Response.json({
          handled: true,
          kind: "suggestions",
          message: suggestionMessage(historyAvailable),
          historyAvailable,
          suggestions,
          cart: cartForClient(await operations.getCart()),
        });
      }

      const { message } = parsed.data;
      if (!isOrderingRequest(message)) {
        return Response.json({ handled: false });
      }
      const options = matchingOptions(preferences, message);
      if (hasExplicitAddIntent(message) && options.length === 1) {
        const option = options[0];
        const cart = await operations.addToCart(option.dish_id);
        return Response.json({
          handled: true,
          kind: "added",
          message: `Added ${option.dish_name} from ${option.restaurant_name} to your cart.`,
          option,
          cart: cartForClient(cart),
        });
      }

      const responseMessage =
        options.length === 0
          ? "I couldn't find a matching dish that fits your profile, budget, and request. Try another dish or adjust the price or spice level."
          : hasExplicitAddIntent(message)
            ? "I found more than one matching restaurant. Choose the exact dish and restaurant below to add it."
            : `Here are ${options.length} matching ${options.length === 1 ? "option" : "options"}, ranked by dish rating. Pick one of the first three to add that exact item.`;
      return Response.json({
        handled: true,
        kind: "options",
        message: responseMessage,
        options,
      });
    } catch (error) {
      if (error instanceof CommerceAuthenticationError) {
        return jsonError("A valid Supabase bearer token is required.", 401);
      }
      if (error instanceof CommerceValidationError) {
        return jsonError(error.message, 400);
      }
      if (error instanceof CommerceOperationError) {
        return jsonError("Your chat order could not be updated.", 503);
      }
      throw error;
    }
  };
}
