import type { Metadata } from "next";
import { LoginForm } from "@/components/LoginForm";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.auth.login.pageTitle };

export default function LoginPage() {
  return <LoginForm />;
}
