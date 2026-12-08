import type { NextConfig } from "next";
import {
  STATIC_SECURITY_HEADERS,
  buildCspHeader,
} from "./src/lib/securityHeaders";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // unzipper (ผ่าน exceljs) require โมดูลนี้ในฟังก์ชัน S3 ที่แอปไม่ได้ใช้ — ชี้ไปที่ stub แทนการติดตั้ง AWS SDK
      "@aws-sdk/client-s3": "./src/lib/stubs/awsClientS3.ts",
    },
  },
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
