import { redirect } from "next/navigation";
import { routes } from "@/lib/routes";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ sessionId?: string | string[] }>;
}) {
  const { sessionId } = await searchParams;
  const id = Array.isArray(sessionId) ? sessionId[0] : sessionId;
  redirect(id ? `${routes.chat}?${new URLSearchParams({ sessionId: id })}` : routes.chat);
}
