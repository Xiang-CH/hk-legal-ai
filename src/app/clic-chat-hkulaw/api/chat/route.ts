import { chatForCourse } from "./handler";

export function POST(req: Request) {
  return chatForCourse(req, "cle");
}
