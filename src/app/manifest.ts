import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Prism by Eiden",
    short_name: "Prism",
    description: "See which ads bring paying customers, and follow up with every lead.",
    start_url: "/overview",
    display: "standalone",
    background_color: "#f1f4f8",
    theme_color: "#f1f4f8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
