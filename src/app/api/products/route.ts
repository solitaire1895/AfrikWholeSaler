import { listProducts, parseListQuery } from "@/lib/queries";
import { isLocale } from "@/i18n/config";

// GET /api/products?category=&sub=&stock=&filter=&sort=&q=&offset=&lang=
// → { items, total }: the next 48 cards of a shop product list ("Show more"
// and the search box). Same filters as the /products address.

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const lang = params.get("lang");
  const result = await listProducts(parseListQuery((n) => params.get(n)), isLocale(lang) ? lang : undefined);
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
