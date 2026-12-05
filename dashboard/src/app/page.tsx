import { AuthGate } from "@/components/AuthGate";
import { LoginForm } from "@/components/LoginForm";

export default function Home() {
  return (
    <AuthGate requireAuth={false}>
      <LoginForm />
    </AuthGate>
  );
}
