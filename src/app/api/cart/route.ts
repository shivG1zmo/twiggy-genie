import { createCartDeleteHandler } from "../../../lib/cart-api";

export const runtime = "nodejs";

export const DELETE = createCartDeleteHandler();
