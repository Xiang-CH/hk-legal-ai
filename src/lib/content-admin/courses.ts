import { z } from "zod";
import type { CourseScope } from "../course";
import type { CourseCaseResolution } from "../course-cases";

export const courseInput = z.object({
  code: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
  label: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\r\n]+$/),
  restrictCases: z.boolean(),
  enabled: z.boolean(),
  version: z.number().int().nonnegative(),
});
export type AdminCourse = CourseScope & {
  enabled: boolean;
  version: number;
  count: number;
};
export type Preview = {
  rows: CourseCaseResolution[];
  duplicates: number[];
  total: number;
  digest: string;
};
export type StoredCase = {
  sourceCitation: string;
  sourceRow: number;
  judgmentId: number;
  matchedBy: string;
};
