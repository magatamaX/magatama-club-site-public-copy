import type { MetadataRoute } from "next";

/**
 * 公開トップ（/）の内容を最後に更新した日。
 * new Date() にするとデプロイのたびに lastmod が変わり、内容を変えていなくても
 * 「更新した」と申告することになる。Googleは不正確な lastmod を無視するため、
 * **公開トップの内容を変えたときだけ**この日付を更新すること。
 */
const TOP_PAGE_UPDATED = "2026-12-03";

/**
 * sitemap.xml（/sitemap.xml として配信される）
 * 検索エンジンに載せるのは公開トップのみ
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: "https://magatama.club/",
      lastModified: new Date(TOP_PAGE_UPDATED),
      changeFrequency: "monthly",
      priority: 1,
    },
  ];
}
