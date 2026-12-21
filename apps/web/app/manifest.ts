import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Krikbuzz Live", short_name: "Krikbuzz", start_url: "/", display: "standalone",
    background_color: "#f5f8f4", theme_color: "#143e31",
    icons: [
      { src: "/krikbuzz-192.png", sizes: "192x192", type: "image/png" },
      { src: "/krikbuzz-512.png", sizes: "512x512", type: "image/png" }
    ]
  };
}
