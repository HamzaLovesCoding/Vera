import type { Metadata } from "next";
import { RegisterForm } from "@/components/RegisterForm";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.auth.register.pageTitle };

export default function RegisterPage() {
  return <RegisterForm />;
}
