import "server-only";

import * as z from "zod/v4";
import {
  CommerceAuthenticationError,
  CommerceValidationError,
  createUserCommerceOperations,
  type CommerceOperations,
  type UserCart,
} from "./user-commerce";

const removeCartItemSchema = z
  .object({ dish_id: z.string().trim().min(1).max(100) })
  .strict();

type OperationsFactory = (token: string) => Promise<CommerceOperations>;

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

export function createCartDeleteHandler(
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
      return jsonError("The cart request is invalid.", 400);
    }
    const parsed = removeCartItemSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError("The cart request is invalid.", 400);
    }

    try {
      const operations = await operationsFactory(token);
      const cart = await operations.setCartQuantity(parsed.data.dish_id, 0);
      return Response.json({ cart: cartForClient(cart) });
    } catch (error) {
      if (error instanceof CommerceAuthenticationError) {
        return jsonError("A valid Supabase bearer token is required.", 401);
      }
      if (error instanceof CommerceValidationError) {
        return jsonError(error.message, 400);
      }
      throw error;
    }
  };
}
