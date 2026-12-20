import { chatForCourse } from "../handler";

export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return chatForCourse(req, (await params).code);
}
