import type { MetadataRoute } from "next";

/**
 * robots.txt（/robots.txt として配信される）
 * 公開ページはトップのみ。非公開側はmiddlewareのnoindexと二重で守る
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/skill-sheet", "/login", "/api/"],
    },
    sitemap: "https://magatama.club/sitemap.xml",
  };
}
