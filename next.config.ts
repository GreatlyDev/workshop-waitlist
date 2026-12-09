import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/workshop": ["./db/supabase-prod-ca.crt"],
  },
};

export default nextConfig;
