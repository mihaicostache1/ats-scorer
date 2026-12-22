import type { Metadata } from "next";
import { SessionExpired } from "@/components/auth/session-expired";

export const metadata: Metadata = { title: "Session ended" };

export default function SessionExpiredPage() {
  return <SessionExpired />;
}
