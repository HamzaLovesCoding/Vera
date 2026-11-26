import type { Metadata } from "next";
import { PatientsList } from "@/components/PatientsList";
import { RequireAuth } from "@/components/SessionGuards";
import { S } from "@/lib/strings";

export const metadata: Metadata = { title: S.patients.pageTitle };

export default function PatientsPage() {
  return (
    <RequireAuth>
      <PatientsList />
    </RequireAuth>
  );
}
