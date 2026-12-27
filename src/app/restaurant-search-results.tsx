"use client";

import { useState } from "react";
import {
  SPICE_CATEGORY_LABELS,
  spiceCategoryForLevel,
} from "../types/catalog";
import type {
  RestaurantSearchResponse,
  RestaurantWithMatches,
} from "../types/restaurant-search";

export type RestaurantResultSort = "rating" | "eta";

export function sortRestaurantMatches(
  restaurants: readonly RestaurantWithMatches[],
  sortBy: RestaurantResultSort,
): RestaurantWithMatches[] {
  return [...restaurants].sort((left, right) =>
    sortBy === "rating"
      ? right.restaurant.rating - left.restaurant.rating ||
        left.eta_minutes - right.eta_minutes
      : left.eta_minutes - right.eta_minutes ||
        right.restaurant.rating - left.restaurant.rating,
  );
}

export type RestaurantSearchState =
  | { status: "idle" | "loading" }
  | { status: "error"; message: string }
  | { status: "empty"; data: RestaurantSearchResponse }
  | { status: "results"; data: RestaurantSearchResponse };

type RestaurantSearchResultsProps = {
  state: RestaurantSearchState;
  onRetry: () => void;
};

export default function RestaurantSearchResults({
  state,
  onRetry,
}: RestaurantSearchResultsProps) {
  const [sortBy, setSortBy] = useState<RestaurantResultSort>("rating");

  if (state.status === "idle") {
    return null;
  }

  return (
    <section
      id="search-results"
      className="results-panel"
      aria-labelledby="results-title"
      aria-busy={state.status === "loading"}
    >
      <div className="results-heading">
        <h2 id="results-title">
          {state.status === "loading" ? "Looking for a match" : "Your matches"}
        </h2>
        {state.status === "results" && (
          <div className="results-sort">
            <label htmlFor="restaurant-sort">Sort by</label>
            <select
              id="restaurant-sort"
              value={sortBy}
              onChange={(event) =>
                setSortBy(event.target.value === "eta" ? "eta" : "rating")
              }
            >
              <option value="rating">Highest rated</option>
              <option value="eta">Fastest delivery</option>
            </select>
          </div>
        )}
      </div>

      {state.status === "loading" && (
        <p className="results-message" role="status" aria-live="polite">
          Searching the restaurant menu…
        </p>
      )}

      {state.status === "error" && (
        <div className="results-message results-error" role="alert">
          <p>{state.message}</p>
          <button className="retry-button" type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}

      {state.status === "empty" && (
        <p className="results-message" role="status">
          No dishes match those filters. Try opening up a preference and search
          again.
        </p>
      )}

      {state.status === "results" && (
        <>
          <p className="results-count" role="status">
            {state.data.restaurants.length}{" "}
            {state.data.restaurants.length === 1 ? "restaurant" : "restaurants"}{" "}
            with matching dishes
          </p>
          <div className="restaurant-results">
            {sortRestaurantMatches(state.data.restaurants, sortBy).map(
              ({ restaurant, distance_km, eta_minutes, dishes }) => (
                <article className="restaurant-result" key={restaurant.id}>
                  <h3>{restaurant.name}</h3>
                  <p className="restaurant-description">
                    {restaurant.description}
                  </p>
                  <p className="restaurant-meta">
                    {restaurant.cuisine} · {restaurant.city} ·{" "}
                    {restaurant.rating.toFixed(1)} rating · Est. delivery{" "}
                    {eta_minutes} min ·{" "}
                    {restaurant.is_open ? "Open now" : "Closed"} ·{" "}
                    {distance_km} km
                  </p>
                  <ul className="matched-dishes">
                    {dishes.map((dish) => (
                      <li key={dish.id}>
                        <span>
                          {dish.name}
                          <span className="dish-meta">
                            {" "}
                            ·{" "}
                            {SPICE_CATEGORY_LABELS[
                              spiceCategoryForLevel(dish.spice_level)
                            ]}{" "}
                            · level {dish.spice_level} · {dish.veg_type} ·{" "}
                            {dish.rating.toFixed(1)} rating · {dish.eta_minutes}{" "}
                            min
                          </span>
                        </span>
                        <strong>₹{dish.price}</strong>
                      </li>
                    ))}
                  </ul>
                </article>
              ),
            )}
          </div>
          <p className="results-price-note">{state.data.price_note}</p>
        </>
      )}
    </section>
  );
}
