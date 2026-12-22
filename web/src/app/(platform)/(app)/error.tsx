"use client";

import { RouteError } from "@/components/common/route-error";

/**
 * An unexpected error inside the workspace. This sits under the app shell's layout, so the sidebar
 * and header stay on screen and only the page is replaced.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
