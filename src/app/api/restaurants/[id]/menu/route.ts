import { MENU_PRICE_NOTE, getRestaurantMenu } from "@/lib/commerce";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const menu = getRestaurantMenu(id);

  if (!menu) {
    return Response.json({ error: "Restaurant not found." }, { status: 404 });
  }

  return Response.json({ ...menu, price_note: MENU_PRICE_NOTE });
}
