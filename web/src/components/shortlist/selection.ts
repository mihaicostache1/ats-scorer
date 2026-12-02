/** Which applications are picked for comparison (F-19). Only application ids go in the URL. */

export const MIN_COMPARE = 2;
export const MAX_COMPARE = 3;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A comma-separated list of application ids: distinct UUIDs only, in order. */
export function parseIds(value: string | null): string[] {
  const ids = (value ?? "").split(",").map((id) => id.trim().toLowerCase());
  return [...new Set(ids.filter((id) => UUID.test(id)))];
}

export const shortlistHref = (jobId: string, selected: readonly string[] = []) =>
  `/jobs/${jobId}/shortlist${selected.length ? `?select=${selected.join(",")}` : ""}`;

export const compareHref = (jobId: string, selected: readonly string[]) =>
  `/jobs/${jobId}/compare?ids=${selected.join(",")}`;
