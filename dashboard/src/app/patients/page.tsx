import { AuthGate } from "@/components/AuthGate";
import { PatientList } from "@/components/PatientList";

export default function PatientsPage() {
  return (
    <AuthGate>
      <PatientList />
    </AuthGate>
  );
}
