import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  server: {
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  },
  client: {
    NEXT_PUBLIC_API_URL: z.string().url().default("http://localhost:8000/api/v1"),
    NEXT_PUBLIC_MOCK_API: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    // True when the data behind the app is synthetic (the demo VM, L-30). The mock API is always
    // demo data, so it shows the banner without this. Inlined at build time, like the others.
    NEXT_PUBLIC_DEMO_DATA: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
  },
  experimental__runtimeEnv: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_MOCK_API: process.env.NEXT_PUBLIC_MOCK_API,
    NEXT_PUBLIC_DEMO_DATA: process.env.NEXT_PUBLIC_DEMO_DATA,
  },
});
