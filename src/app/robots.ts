import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  // Only the landing page is public; everything else needs a login.
  return { rules: { userAgent: "*", allow: ["/$", "/og.png"], disallow: "/" } };
}
