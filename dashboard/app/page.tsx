"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useClinicianSession } from "@/components/useSession";
import { S } from "@/lib/strings";

/** The home page just sends people to the right place. */
export default function HomePage() {
  const router = useRouter();
  const { current, hydrated } = useClinicianSession();
  useEffect(() => {
    if (hydrated) router.replace(current ? "/patients" : "/login");
  }, [hydrated, current, router]);
  return (
    <p role="status" className="muted">
      {S.common.loading}
    </p>
  );
}
