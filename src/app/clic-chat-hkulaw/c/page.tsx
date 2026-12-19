import { enabledCourses } from "@/lib/course-store";
import { Chat } from "@/components/chat";

export const dynamic = "force-dynamic";

export default async function Page() {
  return (
    <Chat
      courses={await enabledCourses()}
      defaultAgenticSearchEnabled={
        process.env.AGENTIC_SEARCH_ENABLED === "true"
      }
    />
  );
}
