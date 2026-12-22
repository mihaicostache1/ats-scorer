import { describe, expect, it } from "vitest";
import { env } from "@/env";
import { publicEnv } from "./public-env";

/** F-30: the browser's zod-free read of the settings must agree with the validated one. */

describe("publicEnv", () => {
  it("gives the same values as the validated env, with the same defaults", () => {
    expect(publicEnv).toEqual({
      NEXT_PUBLIC_API_URL: env.NEXT_PUBLIC_API_URL,
      NEXT_PUBLIC_MOCK_API: env.NEXT_PUBLIC_MOCK_API,
      NEXT_PUBLIC_DEMO_DATA: env.NEXT_PUBLIC_DEMO_DATA,
    });
  });
});
