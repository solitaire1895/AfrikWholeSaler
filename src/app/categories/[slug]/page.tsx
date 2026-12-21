import { pageMetadata } from "@/i18n/page-meta";
import { getT } from "@/i18n/server";
import { categoryName } from "@/i18n/names";
import {
  getCategoryBySlug,
  getCategories,
  getSubCategoriesByCategory,
  listProducts,
  parseListQuery,
} from "@/lib/queries";
import { CategoryBrowser, CategoryNotFound } from "@/components/categories/category-browser";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = await getCategoryBySlug(slug);
  if (!category) return { robots: { index: false } };
  const t = await getT();
  return pageMetadata("category", `/categories/${slug}`, { name: categoryName(t, slug, category.name) });
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const category = await getCategoryBySlug(slug);

  if (!category) {
    return <CategoryNotFound />;
  }

  const [subCategories, initial, allCategories] = await Promise.all([
    getSubCategoriesByCategory(slug),
    // The first 48 products; "Show more" fetches the rest from /api/products.
    listProducts({ ...parseListQuery(() => null), category: slug }),
    getCategories(),
  ]);

  return (
    <CategoryBrowser
      category={category}
      subCategories={subCategories}
      initial={initial}
      allCategories={allCategories}
    />
  );
}