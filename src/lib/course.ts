import { searchPrompt } from "@/lib/prompts";
import { routes } from "@/lib/routes";

/**
 * Course-scoped CLIC-Chat.
 *
 * `cle` is the existing community-legal-education chat: the full judgment
 * database, at the existing URL. Any other course with `restrictCases` searches
 * and fetches only rows in `course_judgments` for that code. The course is
 * chosen by the server route, never by a client field the page could drop.
 */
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

export type CourseCode = keyof typeof COURSES;
export type CourseScope = (typeof COURSES)[CourseCode];

export const PRESCRIBED_CASE_LIST_HEADING = "## Prescribed case list";

export const OUTSIDE_COURSE_CASE_LIST_ERROR =
	"This case is not in the prescribed case list for this course. Tell the user it is not on the prescribed list and do not describe it from memory.";

export function isCourseCode(value: string): value is CourseCode {
	return Object.prototype.hasOwnProperty.call(COURSES, value);
}

export function courseScope(code: CourseCode): CourseScope {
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
	switch (code) {
		case "cle":
			return routes.apiChat;
		case "cp":
			return routes.apiChatCp;
	}
}

export function prescribedCaseListAddendum(scope: CourseScope): string {
	return `${PRESCRIBED_CASE_LIST_HEADING}

This chat can search only the prescribed ${scope.label} case list. search_judgments, case results from full_search, and get_case are limited to that list, including case references returned with a judgment. CLIC pages and legislation are not limited. If a case is not returned, or a tool says it is outside the prescribed list, tell the user that the case is not on the prescribed ${scope.label} case list. Do not describe that case from memory.`;
}

/**
 * CLE returns the caller prompt unchanged (including undefined, so the agent
 * keeps its built-in default). A restricted course always includes the
 * prescribed-list paragraph, even when the dev panel sends a custom prompt.
 */
export function applyCourseInstructions(systemPrompt: string | undefined, scope: CourseScope): string | undefined {
	if (!scope.restrictCases) return systemPrompt;
	const base = systemPrompt ?? searchPrompt;
	if (base.includes(PRESCRIBED_CASE_LIST_HEADING)) return base;
	return `${base}\n\n${prescribedCaseListAddendum(scope)}`;
}
