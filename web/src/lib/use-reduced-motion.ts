"use client";

import * as React from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

const supported = () => typeof window !== "undefined" && typeof window.matchMedia === "function";

function subscribe(onChange: () => void) {
  if (!supported()) return () => {};
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * Whether the person asked for less motion. CSS covers transitions and keyframes (the block in
 * globals.css); this is for the things CSS can't reach, such as a drag library's drop animation.
 * Follows the setting live, and is false on the server and during the first render.
 */
export function useReducedMotion(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => supported() && window.matchMedia(QUERY).matches,
    () => false
  );
}
