import type { Metadata } from "next";
import { AccessRequests } from "@/components/AccessRequests";
import { RequireAuth } from "@/components/SessionGuards";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.requests.pageTitle };

export default function RequestsPage() {
  return (
    <RequireAuth>
      <AccessRequests />
    </RequireAuth>
  );
}
