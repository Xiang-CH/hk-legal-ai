import { Suspense } from "react";
import ContentDashboard from "./dashboard";
export const metadata = {
  title: "CLIC administration | Internal",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <Suspense><ContentDashboard /></Suspense>;
}
