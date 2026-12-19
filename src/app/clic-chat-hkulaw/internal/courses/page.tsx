import ContentDashboard from "../content/dashboard";

export const metadata = {
  title: "Course management | CLIC Chat",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ContentDashboard courses />;
}
