import { redirect } from "next/navigation";
import { APP_BASE_PATH } from "@/lib/routes";

export default function Page() {
  redirect(APP_BASE_PATH + "/internal/content?tab=courses");
}
