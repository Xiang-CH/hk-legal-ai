import {
  loadActiveId,
  loadConversationList,
  newConversationId,
  NEW_CONVERSATION_TITLE,
  saveConversationList,
} from "./conversations";
import { COURSES, type CourseScope, type CourseCode } from "./course";

const key = "clic-chat:course";

export function loadCourse(
  courses: CourseScope[] = Object.values(COURSES),
): CourseCode | null {
  try {
    const saved = window.localStorage.getItem(key);
    return saved && courses.some((c) => c.code === saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveCourse(course: CourseCode) {
  window.localStorage.setItem(key, course);
}

export function sessionCourse(
  id: string | null,
  courses: CourseScope[] = Object.values(COURSES),
): CourseCode | null {
  if (!id) return null;
  for (const { code } of courses) {
    if (loadConversationList(code).some((chat) => chat.id === id)) return code;
  }
  return null;
}

export function resumeSession(course: CourseCode): string | null {
  const list = loadConversationList(course);
  const active = loadActiveId(course);
  return list.find((chat) => chat.id === active)?.id ?? list[0]?.id ?? null;
}

// The Next router can publish the URL before the React preference update.
// Always navigate to a session that already belongs to the destination course.
export function sessionForSwitch(course: CourseCode): string | null {
  const existing = resumeSession(course);
  if (existing) return existing;
  const id = newConversationId();
  const now = Date.now();
  const saved = saveConversationList(
    [{ id, title: NEW_CONVERSATION_TITLE, createdAt: now, updatedAt: now }],
    course,
  );
  return saved ? id : null;
}
