import type { NextConfig } from "next";
import {
  STATIC_SECURITY_HEADERS,
  buildCspHeader,
} from "./src/lib/securityHeaders";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          ...STATIC_SECURITY_HEADERS,
          {
            key: "Content-Security-Policy",
            value: buildCspHeader({ isDev }),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
