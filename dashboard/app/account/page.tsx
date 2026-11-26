import type { Metadata } from "next";
import { AccountView } from "@/components/AccountView";
import { RequireAuth } from "@/components/SessionGuards";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.account.pageTitle };

export default function AccountPage() {
  return (
    <RequireAuth>
      <AccountView />
    </RequireAuth>
  );
}
