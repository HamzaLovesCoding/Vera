import type { Metadata } from "next";
import { PatientView } from "@/components/PatientView";
import { RequireAuth } from "@/components/SessionGuards";
import { S } from "@/lib/strings";

// Generic title on purpose: a patient's name must not end up in browser history.
export const metadata: Metadata = { title: S.patient.pageTitle };

export default async function PatientPage({ params }: { params: Promise<{ pid: string }> }) {
  const { pid } = await params;
  return (
    <RequireAuth>
      <PatientView key={pid} patientId={pid} />
    </RequireAuth>
  );
}
