import { courseScope } from "@/lib/course";
import { handleChatRequest } from "../route";

export const dynamic = "force-dynamic";

const scope = courseScope("cp");

/** Civil Procedure chat. The course is fixed by this route, not by the request body. */
export function POST(req: Request) {
	return handleChatRequest(req, scope);
}
