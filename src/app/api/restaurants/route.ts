import {
  CommerceInputError,
  DEFAULT_SIMULATED_TRAVEL_SPEED_KMH,
  MENU_PRICE_NOTE,
  parseRestaurantFilters,
  searchRestaurants,
} from "@/lib/commerce";

export function GET(request: Request) {
  try {
    const filters = parseRestaurantFilters(
      new URL(request.url).searchParams,
    );
    return Response.json({
      restaurants: searchRestaurants(filters),
      estimate: {
        travel_speed_kmh: DEFAULT_SIMULATED_TRAVEL_SPEED_KMH,
        method:
          "Haversine distance plus the matched dish prep time; when user coordinates are absent, the origin is the mean restaurant coordinate for that city.",
      },
      price_note: MENU_PRICE_NOTE,
    });
  } catch (error) {
    if (error instanceof CommerceInputError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }
}
