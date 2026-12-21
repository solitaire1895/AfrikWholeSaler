import { pageMetadata } from "@/i18n/page-meta";
import { getT } from "@/i18n/server";
import { categoryName, subCategoryName } from "@/i18n/names";
import {
  getCategoryBySlug,
  getCategories,
  getSubCategoriesByCategory,
  listProducts,
  parseListQuery,
} from "@/lib/queries";
import { CategoryBrowser, CategoryNotFound } from "@/components/categories/category-browser";

// /categories/<category>/<sub-category>: the category page, showing one
// sub-category, with its own address, title and description so search
// engines can list it. Everything comes from the cached catalogue.

type Params = Promise<{ slug: string; sub: string }>;

async function load(slug: string, sub: string) {
  const [category, subCategories] = await Promise.all([getCategoryBySlug(slug), getSubCategoriesByCategory(slug)]);
  const subCategory = subCategories.find((s) => s.slug === sub) ?? null;
  return { category, subCategories, subCategory };
}

export async function generateMetadata({ params }: { params: Params }) {
  const { slug, sub } = await params;
  const { category, subCategory } = await load(slug, sub);
  if (!category || !subCategory) return { robots: { index: false } };
  const t = await getT();
  return pageMetadata(
    "subCategory",
    `/categories/${slug}/${sub}`,
    {
      name: subCategoryName(t, subCategory.slug, subCategory.name),
      category: categoryName(t, category.slug, category.name),
      n: subCategory.productCount,
    },
    // An empty sub-category is a thin page: kept out of search results until it has products.
    { index: subCategory.productCount > 0 }
  );
}

export default async function SubCategoryPage({ params }: { params: Params }) {
  const { slug, sub } = await params;
  const { category, subCategories, subCategory } = await load(slug, sub);
  if (!category || !subCategory) return <CategoryNotFound />;

  const [initial, allCategories] = await Promise.all([
    listProducts({ ...parseListQuery(() => null), category: slug, sub }),
    getCategories(),
  ]);

  return (
    <CategoryBrowser
      category={category}
      subCategories={subCategories}
      subCategory={subCategory}
      initial={initial}
      allCategories={allCategories}
    />
  );
}
