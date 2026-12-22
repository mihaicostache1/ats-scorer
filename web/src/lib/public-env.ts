/**
 * The `NEXT_PUBLIC_*` settings, read for the browser without a validation library.
 *
 * `src/env.ts` (t3-env with zod) checks them too, but importing it from client code put all of zod
 * (about 30 KB gzipped) into the code every page loads, to check three strings the build has already
 * checked: `next.config.ts` imports it, so a bad value fails the build and `next start` before any
 * page is served. The browser only needs the values. Keep the defaults here equal to env.ts's
 * (`public-env.test.ts` fails if they drift), and read each variable by its full name, because that
 * is what Next replaces at build time.
 */

export const DEFAULT_API_URL = "http://localhost:8000/api/v1";

function flag(value: string | undefined, fallback: boolean): boolean {
  return value === "true" ? true : value === "false" ? false : fallback;
}

export const publicEnv = {
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL,
  /** `true` unless set to "false": the MSW mocks answer every request. */
  NEXT_PUBLIC_MOCK_API: flag(process.env.NEXT_PUBLIC_MOCK_API, true),
  /** The data is synthetic (the demo VM). The mock API counts as demo data on its own. */
  NEXT_PUBLIC_DEMO_DATA: flag(process.env.NEXT_PUBLIC_DEMO_DATA, false),
};
