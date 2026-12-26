import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dish, Restaurant } from "../types/catalog";

const dataDirectory = join(
  process.cwd(),
  "data",
  "seed",
  "twiggy_genie_v1",
);

function readJsonArray<T>(filename: string): T[] {
  const contents = readFileSync(join(dataDirectory, filename), "utf8");
  const data: unknown = JSON.parse(contents);

  if (!Array.isArray(data)) {
    throw new TypeError(`Catalog file must contain a JSON array: ${filename}`);
  }

  return data as T[];
}

const restaurants = readJsonArray<Restaurant>("restaurants.json");
const dishes = readJsonArray<Dish>("dishes.json");

const restaurantsById = new Map<string, Restaurant>();
const dishesById = new Map<string, Dish>();
const menusByRestaurantId = new Map<string, Dish[]>();

for (const restaurant of restaurants) {
  restaurantsById.set(restaurant.id, restaurant);
  menusByRestaurantId.set(restaurant.id, []);
}

for (const dish of dishes) {
  dishesById.set(dish.id, dish);

  const menu = menusByRestaurantId.get(dish.restaurant_id);

  if (!menu) {
    throw new Error(
      `Dish ${dish.id} references unknown restaurant ${dish.restaurant_id}`,
    );
  }

  menu.push(dish);
}

export function getRestaurantById(id: string): Restaurant | undefined {
  return restaurantsById.get(id);
}

export function getRestaurants(): readonly Restaurant[] {
  return restaurants;
}

export function getDishById(id: string): Dish | undefined {
  return dishesById.get(id);
}

export function getDishes(): readonly Dish[] {
  return dishes;
}

export function getMenuByRestaurantId(
  restaurantId: string,
): readonly Dish[] | undefined {
  return menusByRestaurantId.get(restaurantId);
}
