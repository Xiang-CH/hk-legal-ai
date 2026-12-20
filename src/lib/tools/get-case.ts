import { fulltextEnabled, getFulltext, documentOutputSchema } from "@/lib/judgment-fulltext";
import { caseCourseCode, courseScope, OUTSIDE_COURSE_CASE_LIST_ERROR, type CourseScope } from "@/lib/course";
import { tool } from "ai";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { TOOL_TIMEOUT_MS, withTimeout, withToolSpan, errorPayloadSchema } from "./shared";

const getCaseInput = z.object({
 judgment_id:z.number().int().positive().optional(),
 paragraph_label:z.string().regex(/^\d+[A-Za-z]?$/).optional().describe("Exact paragraph number printed in the judgment, e.g. 26. Use this for a requested paragraph number; internal positions are NOT paragraph numbers."),
 language_code:z.enum(["en","tc","sc"]).optional().describe("Requested original language: tc for traditional Chinese, sc for simplified Chinese, en for English. Selects the matching judgment language; never translate text and call it an original quotation."),
 start_position:z.number().int().min(0).optional().describe("Zero-based content block index, NOT the printed paragraph number."),
 end_position:z.number().int().min(0).optional().describe("Inclusive zero-based block index. At most 100 blocks, e.g. 0 through 99."),
 reference_direction:z.enum(["incoming","outgoing","both","none"]).default("none"),
 reference_limit:z.number().int().min(1).max(100).default(20),
 reference_after:z.string().regex(/^\d{1,18}$/).optional().describe("Continue references after the previous nextReferenceId."),
 legislation_after:z.string().regex(/^\d{1,18}$/).optional().describe("Continue legislation references after nextLegislationId."),
	action_no: z.string().optional().describe("Case action number, e.g. the caseAct identifier."),
	case_name: z.string().optional().describe("Party name or title fragment to match."),
});
type GetCaseInput = z.infer<typeof getCaseInput>;

export const caseToolOutputSchema = z.union([
 documentOutputSchema,
	z.strictObject({
		cases: z.array(z.strictObject({
			caseAct: z.string(),
			title: z.string(),
			judgments: z.array(z.strictObject({
				id: z.number(),
				chunk_no: z.literal(0),
				neutralCitation: z.string(),
				courtName: z.string(),
				year: z.number(),
				date: z.string(),
				url: z.string(),
				summary: z.string().nullable(),
			})),
		})),
	}),
	errorPayloadSchema,
]);
export type CaseToolOutput = z.infer<typeof caseToolOutputSchema>;

const GET_CASE_DESCRIPTION =
	"Fetch a Hong Kong case by action number or party-name fragment with linked judgment summaries. When full-text retrieval is enabled, use judgment_id, language_code and paragraph_label to fetch a requested printed paragraph in its original language. For exploratory reading, pass judgment_id and a bounded zero-based start_position/end_position range to fetch original paragraphs and optional incoming/outgoing references. Large responses explicitly report truncation; use narrower ranges or search passages for more context.";

const judgmentSelect = {
	id: true,
	neutralCitation: true,
	courtName: true,
	year: true,
	date: true,
	url: true,
	summary: true,
} as const;

function caseFilters(args: GetCaseInput) {
	return {
		...(args.action_no?.trim() ? { caseAct: { contains: args.action_no.trim(), mode: "insensitive" as const } } : {}),
		...(args.case_name?.trim() ? { title: { contains: args.case_name.trim(), mode: "insensitive" as const } } : {}),
	};
}

function missingCaseError(args: GetCaseInput): string {
	return `get_case: no case found for ${args.action_no?.trim() ? `action_no=${args.action_no.trim()} ` : ""}${args.case_name?.trim() ? `case_name=${args.case_name.trim()}` : ""}`.trim();
}

function mapCases(cases: Array<{
	caseAct: string;
	title: string;
	judgments: Array<{
		id: number;
		neutralCitation: string;
		courtName: string;
		year: number;
		date: Date;
		url: string;
		summary: string | null;
	}>;
}>): CaseToolOutput {
	return {
		cases: cases.map((item) => ({
			caseAct: item.caseAct,
			title: item.title,
			judgments: item.judgments.map((judgment) => ({
				id: judgment.id,
				chunk_no: 0 as const,
				neutralCitation: judgment.neutralCitation,
				courtName: judgment.courtName,
				year: judgment.year,
				date: judgment.date.toISOString(),
				url: judgment.url,
				summary: judgment.summary,
			})),
		})),
	};
}

/**
 * get_case: fulfills the `get_case` promise in src/lib/prompts/search.ts —
 * full-text fetch of a case by action number and/or case (party) name, with
 * linked judgments (neutral citation, court, year, url, summary).
 * A restricted course cannot return judgments, or case references, outside its list.
 */
export function createGetCaseTool(scope: CourseScope = courseScope("cle")) {
	const courseCode = caseCourseCode(scope);
	return tool({
		description: courseCode
			? `${GET_CASE_DESCRIPTION} Only judgments on the prescribed case list for this course can be fetched, and case-reference lists omit every case outside that list.`
			: GET_CASE_DESCRIPTION,
		inputSchema: getCaseInput,
		outputSchema: caseToolOutputSchema,
		execute: async (args: GetCaseInput): Promise<CaseToolOutput> => {
			try {
				return await withTimeout(
					withToolSpan("tool:get_case", args, async () => {
						if(args.judgment_id !== undefined) {
 if (courseCode) {
  const judgment = await prisma.judgment.findUnique({
   where: { id: args.judgment_id },
   select: { id: true, courseMemberships: { where: { courseCode }, select: { judgmentId: true }, take: 1 } },
  });
  if (!judgment) return { error: "get_case: judgment not found" };
  if (judgment.courseMemberships.length === 0) return { error: OUTSIDE_COURSE_CASE_LIST_ERROR };
 }
 if(!fulltextEnabled()) return {error:"Judgment full text is disabled"};
 if(!args.paragraph_label && (args.start_position===undefined || args.end_position===undefined || args.end_position<args.start_position || args.end_position-args.start_position>=100)) return {error:"Provide a bounded start_position/end_position range of at most 100 paragraphs"};
 return getFulltext(args.judgment_id,args.start_position??0,args.end_position??99,args.reference_direction,args.reference_limit,args.reference_after,args.legislation_after,{paragraphLabel:args.paragraph_label,languageCode:args.language_code}, courseCode);
 }
 if (!args.action_no?.trim() && !args.case_name?.trim()) {
							return { error: "get_case: provide at least one of action_no or case_name" };
						}
						const filters = caseFilters(args);
						if (courseCode) {
							const cases = await prisma.case.findMany({
								where: {
									...filters,
									judgments: { some: { courseMemberships: { some: { courseCode } } } },
								},
								select: {
									caseAct: true,
									title: true,
									judgments: {
										where: { courseMemberships: { some: { courseCode } } },
										select: judgmentSelect,
										orderBy: { date: "desc" },
										take: 5,
									},
								},
								take: 5,
							});
							if (cases.length === 0) {
								const outside = await prisma.case.findFirst({ where: filters, select: { id: true } });
								return { error: outside ? OUTSIDE_COURSE_CASE_LIST_ERROR : missingCaseError(args) };
							}
							return mapCases(cases);
						}
						const cases = await prisma.case.findMany({
							where: filters,
							select: {
								caseAct: true,
								title: true,
								judgments: {
									select: judgmentSelect,
									orderBy: { date: "desc" },
									take: 5,
								},
							},
							take: 5,
						});
						if (cases.length === 0) {
							return { error: missingCaseError(args) };
						}
						return mapCases(cases);
					}),
					TOOL_TIMEOUT_MS,
					"get_case",
				);
			} catch (err) {
				return { error: `get_case failed: ${err instanceof Error ? err.message : String(err)}` };
			}
		},
	});
}

export const getCaseTool = createGetCaseTool();
