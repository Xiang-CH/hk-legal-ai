import { searchPrompt } from "@/lib/prompts";
import { routes } from "@/lib/routes";

// Built-in defaults for tools outside a request. Student routes use the live catalog.
export const COURSES = {
	cle: {
		code: "cle",
		label: "Community Legal Education",
		restrictCases: false,
	},
	cp: {
		code: "cp",
		label: "Civil Procedure",
		restrictCases: true,
	},
} as const;

export type CourseCode = string;
export type CourseScope = { code: string; label: string; restrictCases: boolean };

export const PRESCRIBED_CASE_LIST_HEADING = "## Prescribed case list";

export const OUTSIDE_COURSE_CASE_LIST_ERROR =
	"This case is not in the prescribed case list for this course. Tell the user it is not on the prescribed list and do not describe it from memory.";

export function courseScope(code: keyof typeof COURSES): CourseScope {
  return COURSES[code];
}

/** Course code to bind into case search, or undefined for the full corpus. */
export function caseCourseCode(scope: CourseScope): string | undefined {
	if (!scope.restrictCases) return undefined;
	const code: string = scope.code;
	if (!code || code === "cle") {
		throw new Error("Restricted case search requires a course code other than cle");
	}
	return code;
}

export function courseChatApi(code: CourseCode): string {
	return code === "cle" ? routes.apiChat : `${routes.apiChat}/${encodeURIComponent(code)}`;
}

export function prescribedCaseListAddendum(scope: CourseScope): string {
	return `${PRESCRIBED_CASE_LIST_HEADING}

This chat can search only the prescribed ${scope.label} case list. search_judgments, case results from full_search, and get_case are limited to that list, including case references returned with a judgment. CLIC pages and legislation are not limited. Only say a case is outside the prescribed list when a tool explicitly confirms it is excluded. If a search is empty, incomplete, times out, or fails to return the requested case or document, say you could not verify it. Do not describe unverified or excluded cases from memory.`;
}

/**
 * CLE returns the caller prompt unchanged (including undefined, so the agent
 * keeps its built-in default). A restricted course always includes the
 * prescribed-list paragraph, even when the dev panel sends a custom prompt.
 */
export function applyCourseInstructions(systemPrompt: string | undefined, scope: CourseScope): string | undefined {
	if (!scope.restrictCases) return systemPrompt;
	const base = systemPrompt ?? searchPrompt;
	const addendum = prescribedCaseListAddendum(scope);
	return base.includes(addendum) ? base : `${base}\n\n${addendum}`;
}
