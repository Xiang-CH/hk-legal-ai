/**
 * Load a course's prescribed case list from a spreadsheet into course_judgments.
 *
 * Cases.xlsx is not in this repo. Its columns are unknown, so map them with
 * --mapping (see scripts/courses/column-mapping.example.json). The default
 * mapping only tries common header names and fails if none of them exist.
 *
 * Matching order: neutral citation, then parallel citation, then citation alias.
 * A match stores every Judgment that shares that case's court, year, and number.
 *
 * Dry run (no database writes):
 *   pnpm course:load -- --course cp --file /path/to/Cases.xlsx --mapping scripts/courses/column-mapping.example.json
 *
 * Replace the stored list after the migration has been applied:
 *   pnpm course:load -- --course cp --file /path/to/Cases.xlsx --mapping /path/to/mapping.json --apply
 *
 * --apply refuses to write when any row is unmatched or ambiguous.
 * --allow-partial stores the unique matches and still exits 1.
 * Point DATABASE_URL at the database you mean to change. This script does not
 * know which database is production.
 */
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/prisma";
import { COURSES, isCourseCode, type CourseCode } from "@/lib/course";
import {
	DEFAULT_COURSE_CASE_COLUMN_MAPPING,
	parseCourseCaseColumnMapping,
	planCourseCaseLoad,
	readCourseCaseWorkbook,
	resolveCourseCases,
	type ResolvedCourseCaseColumns,
} from "@/lib/course-cases";

function option(name: string): string | undefined {
	const index = process.argv.indexOf(`--${name}`);
	if (index < 0) return undefined;
	const value = process.argv[index + 1];
	if (!value || value.startsWith("--")) {
		throw new Error(`Missing value for --${name}`);
	}
	return value;
}

function columnName(columns: ResolvedCourseCaseColumns, field: "neutralCitation" | "parallelCitation" | "citationAlias"): string {
	const index = columns[field];
	if (!index) return "(not mapped)";
	return columns.headers[index - 1] ?? `(column ${index})`;
}

async function main() {
	if (process.argv.includes("--help")) {
		console.log("Usage: pnpm course:load -- --course cp --file Cases.xlsx [--mapping mapping.json] [--apply] [--allow-partial]");
		return;
	}
	const course = option("course");
	const file = option("file");
	if (!course || !file) {
		throw new Error("Pass --course and --file. Run with --help for usage.");
	}
	if (!isCourseCode(course) || !COURSES[course].restrictCases) {
		const codes = (Object.keys(COURSES) as CourseCode[]).filter((code) => COURSES[code].restrictCases);
		throw new Error(`--course must be a restricted course (${codes.join(", ")}). cle searches the full database and has no case list.`);
	}
	const mappingPath = option("mapping");
	const mapping = mappingPath
		? parseCourseCaseColumnMapping(JSON.parse(readFileSync(mappingPath, "utf8")))
		: DEFAULT_COURSE_CASE_COLUMN_MAPPING;
	const apply = process.argv.includes("--apply");
	const allowPartial = process.argv.includes("--allow-partial");
	const workbook = await readCourseCaseWorkbook(readFileSync(file), mapping);
	console.log(`Course: ${course}`);
	console.log(`Sheet rows with content: ${workbook.rows.length}`);
	console.log(`Neutral citation column: ${columnName(workbook.columns, "neutralCitation")}`);
	console.log(`Parallel citation column: ${columnName(workbook.columns, "parallelCitation")}`);
	console.log(`Citation alias column: ${columnName(workbook.columns, "citationAlias")}`);

	const [judgments, parallelCitations, aliases] = await Promise.all([
		prisma.judgment.findMany({
			select: { id: true, neutralCitation: true, courtName: true, year: true, number: true },
		}),
		prisma.parallelCitations.findMany({ select: { judgmentId: true, citation: true } }),
		prisma.judgmentCitationAlias.findMany({ select: { judgmentId: true, original: true, normalized: true } }),
	]);
	const plan = planCourseCaseLoad(resolveCourseCases(workbook.rows, { judgments, parallelCitations, aliases }));
	console.log(`Matched rows: ${plan.matched.length}`);
	console.log(`Judgments to store: ${plan.inserts.length}`);
	console.log(`Unmatched rows: ${plan.unmatched.length}`);
	console.log(`Ambiguous rows: ${plan.ambiguous.length}`);
	console.log(`Duplicate judgment ids (earliest row kept): ${plan.duplicateJudgmentIds.length}`);
	for (const row of plan.unmatched) {
		console.log(`UNMATCHED row ${row.sourceRow}: ${row.reason}${row.sourceCitation ? ` — ${row.sourceCitation}` : ""}`);
	}
	for (const row of plan.ambiguous) {
		console.log(`AMBIGUOUS row ${row.sourceRow}: ${row.reason} — ${row.sourceCitation} — judgment ids ${row.judgmentIds.join(", ")}`);
	}
	const problems = plan.unmatched.length + plan.ambiguous.length;
	if (!apply) {
		console.log("Dry run: no rows written. Pass --apply to replace course_judgments for this course.");
		if (problems) process.exitCode = 1;
		return;
	}
	if (problems && !allowPartial) {
		throw new Error("Refusing to write because some rows are unmatched or ambiguous. Fix the sheet or mapping, or pass --allow-partial to store the unique matches only.");
	}
	await prisma.$transaction(async (tx) => {
		await tx.courseJudgment.deleteMany({ where: { courseCode: course } });
		for (let offset = 0; offset < plan.inserts.length; offset += 500) {
			await tx.courseJudgment.createMany({
				data: plan.inserts.slice(offset, offset + 500).map((row) => ({
					courseCode: course,
					judgmentId: row.judgmentId,
					sourceCitation: row.sourceCitation,
					matchedBy: row.matchedBy,
					sourceRow: row.sourceRow,
				})),
			});
		}
	});
	console.log(`Replaced course_judgments for ${course} with ${plan.inserts.length} judgments.`);
	if (problems) process.exitCode = 1;
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
