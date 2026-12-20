import { prisma } from "./prisma";
import { type CourseScope } from "./course";

const select = { code: true, label: true, restrictCases: true };

export function enabledCourses(): Promise<CourseScope[]> {
  return prisma.course.findMany({
    where: { enabled: true },
    select,
    orderBy: { code: "asc" },
  });
}

export function enabledCourse(code: string) {
  return prisma.course.findFirst({ where: { code, enabled: true }, select });
}
