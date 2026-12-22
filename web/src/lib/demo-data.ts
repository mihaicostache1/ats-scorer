/**
 * Whether the app is running on synthetic data, so people can't mistake it for a real workspace.
 * The mock API (`NEXT_PUBLIC_MOCK_API`) is always invented data. A real API in front of the demo
 * organization (the demo VM, L-30, or `make demo-data`) says so with `NEXT_PUBLIC_DEMO_DATA`.
 */
export function isDemoData(flags: {
  NEXT_PUBLIC_MOCK_API: boolean;
  NEXT_PUBLIC_DEMO_DATA: boolean;
}) {
  return flags.NEXT_PUBLIC_MOCK_API || flags.NEXT_PUBLIC_DEMO_DATA;
}
