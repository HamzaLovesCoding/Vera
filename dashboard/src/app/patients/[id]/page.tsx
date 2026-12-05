import { Suspense } from "react";

import { AuthGate } from "@/components/AuthGate";
import { PatientView } from "@/components/PatientView";
import { C } from "@/lib/copy";

// Everything patient-specific is fetched and decrypted in the browser, never on the Next server.
export default function PatientPage() {
  return (
    <Suspense fallback={<p className="text-muted">{C.loading}</p>}>
      <AuthGate>
        <PatientView />
      </AuthGate>
    </Suspense>
  );
}
