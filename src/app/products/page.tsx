import { pageMetadata } from "@/i18n/page-meta";
import { Suspense } from "react";
import { getCategories, getSubCategories, listProducts, parseListQuery } from "@/lib/queries";
import { ProductsBrowser } from "@/components/products/products-browser";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata() {
  const categories = await getCategories();
  const n = categories.reduce((sum, c) => sum + (c.productCount || 0), 0);
  // "4100+": rounded down to the hundred, so the text doesn't change with every new product.
  return pageMetadata("products", "/products", { n: n >= 100 ? Math.floor(n / 100) * 100 : n });
}

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const query = parseListQuery((name) => {
    const v = sp[name];
    return Array.isArray(v) ? v[0] : v;
  });
  // The first 48 products of the list in the address; "Show more" fetches the rest.
  const [initial, categories, subCategories] = await Promise.all([
    listProducts({ ...query, offset: 0 }),
    getCategories(),
    getSubCategories(),
  ]);

  return (
    <Suspense fallback={null}>
      <ProductsBrowser initial={initial} categories={categories} subCategories={subCategories} />
    </Suspense>
  );
}
