import type { Workbook } from "exceljs";
import { z } from "zod";

/**
 * Resolve a course spreadsheet to Judgment ids.
 *
 * The HKU Cases.xlsx column layout is not in this repo. Callers pass a mapping
 * from logical citation fields to header names. Matching order for each row is
 * neutral citation, then parallel citation, then citation alias. A hit expands
 * to every Judgment that shares court, year, and number (language variants).
 */

export interface CourseCaseColumnMapping {
	/** 1-based worksheet index, or a sheet name. Default: the first sheet. */
	sheet?: number | string;
	/** 1-based header row. Default: 1. */
	headerRow?: number;
	columns: {
		neutralCitation?: string[];
		parallelCitation?: string[];
		citationAlias?: string[];
	};
}

export const DEFAULT_COURSE_CASE_COLUMN_MAPPING: CourseCaseColumnMapping = {
	sheet: 1,
	headerRow: 1,
	columns: {
		neutralCitation: ["Neutral Citation", "Neutral citation", "neutral_citation", "NeutralCitation", "Citation"],
		parallelCitation: ["Parallel Citation", "Parallel citation", "Reported Citation", "Other Citation", "ParallelCitation"],
		citationAlias: ["Citation Alias", "Alias", "Also cited as", "CitationAlias"],
	},
};

const mappingSchema = z.strictObject({
	sheet: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
	headerRow: z.number().int().positive().optional(),
	columns: z.strictObject({
		neutralCitation: z.array(z.string().min(1)).min(1).optional(),
		parallelCitation: z.array(z.string().min(1)).min(1).optional(),
		citationAlias: z.array(z.string().min(1)).min(1).optional(),
	}),
}).refine(
	(mapping) => Boolean(mapping.columns.neutralCitation || mapping.columns.parallelCitation || mapping.columns.citationAlias),
	{ message: "Mapping needs at least one of neutralCitation, parallelCitation, or citationAlias" },
);

export function parseCourseCaseColumnMapping(value: unknown): CourseCaseColumnMapping {
	return mappingSchema.parse(value);
}

export interface CatalogJudgment {
	id: number;
	neutralCitation: string;
	courtName: string;
	year: number;
	number: number;
}

export interface CitationCatalog {
	judgments: CatalogJudgment[];
	parallelCitations: { judgmentId: number; citation: string }[];
	aliases: { judgmentId: number; original: string; normalized: string }[];
}

export interface CourseCaseInputRow {
	sourceRow: number;
	neutralCitation: string | null;
	parallelCitation: string | null;
	citationAlias: string | null;
}

export type CitationMatchMethod = "neutral_citation" | "parallel_citation" | "citation_alias";

export type CourseCaseResolution =
	| {
		status: "matched";
		sourceRow: number;
		sourceCitation: string;
		matchedBy: CitationMatchMethod;
		judgmentIds: number[];
	}
	| {
		status: "unmatched";
		sourceRow: number;
		sourceCitation: string;
		reason: string;
	}
	| {
		status: "ambiguous";
		sourceRow: number;
		sourceCitation: string;
		matchedBy: CitationMatchMethod;
		judgmentIds: number[];
		reason: string;
	};

export interface CourseCaseInsert {
	judgmentId: number;
	sourceRow: number;
	sourceCitation: string;
	matchedBy: CitationMatchMethod;
}

export interface CourseCaseLoadPlan {
	matched: Array<Extract<CourseCaseResolution, { status: "matched" }>>;
	unmatched: Array<Extract<CourseCaseResolution, { status: "unmatched" }>>;
	ambiguous: Array<Extract<CourseCaseResolution, { status: "ambiguous" }>>;
	inserts: CourseCaseInsert[];
	/** Judgment ids claimed by more than one spreadsheet row. The earliest row is stored. */
	duplicateJudgmentIds: number[];
}

export function normalizeCitation(value: string): string {
	return value
		.normalize("NFKC")
		.replace(/[\u00a0\u2000-\u200b\u202f\u3000]/g, " ")
		.replace(/[“”«»]/g, "\"")
		.replace(/[‘’]/g, "'")
		.trim()
		.replace(/^["'`]+|["'`]+$/g, "")
		.replace(/\s+/g, " ")
		.toUpperCase()
		.replace(/\[\s+/g, "[")
		.replace(/\s+\]/g, "]")
		.replace(/\(\s+/g, "(")
		.replace(/\s+\)/g, ")")
		.replace(/\s*\/\s*/g, "/")
		.replace(/\s+,/g, ",")
		.replace(/,\s*/g, ", ")
		.replace(/\s+/g, " ")
		.trim();
}

export function compactCitation(value: string): string {
	return normalizeCitation(value).replace(/\s+/g, "");
}

function familyKey(judgment: Pick<CatalogJudgment, "courtName" | "year" | "number">): string {
	return `${judgment.courtName.trim().toUpperCase()}|${judgment.year}|${judgment.number}`;
}

type FamilyIndex = Map<string, Map<string, number[]>>;

function addCitation(index: FamilyIndex, citation: string, family: string, judgmentIds: number[]) {
	const normalized = normalizeCitation(citation);
	if (!normalized) return;
	const keys = new Set([normalized, compactCitation(citation)]);
	for (const key of keys) {
		const families = index.get(key) ?? new Map<string, number[]>();
		const existing = families.get(family) ?? [];
		const ids = new Set([...existing, ...judgmentIds]);
		families.set(family, [...ids].sort((a, b) => a - b));
		index.set(key, families);
	}
}

export function buildCitationIndex(catalog: CitationCatalog) {
	const byId = new Map(catalog.judgments.map((judgment) => [judgment.id, judgment]));
	const idsByFamily = new Map<string, number[]>();
	for (const judgment of catalog.judgments) {
		const key = familyKey(judgment);
		const ids = idsByFamily.get(key) ?? [];
		ids.push(judgment.id);
		idsByFamily.set(key, ids);
	}
	const neutral: FamilyIndex = new Map();
	const parallel: FamilyIndex = new Map();
	const alias: FamilyIndex = new Map();
	for (const judgment of catalog.judgments) {
		const family = familyKey(judgment);
		addCitation(neutral, judgment.neutralCitation, family, idsByFamily.get(family) ?? [judgment.id]);
	}
	for (const row of catalog.parallelCitations) {
		const judgment = byId.get(row.judgmentId);
		if (!judgment) continue;
		const family = familyKey(judgment);
		addCitation(parallel, row.citation, family, idsByFamily.get(family) ?? [judgment.id]);
	}
	for (const row of catalog.aliases) {
		const judgment = byId.get(row.judgmentId);
		if (!judgment) continue;
		const family = familyKey(judgment);
		const ids = idsByFamily.get(family) ?? [judgment.id];
		addCitation(alias, row.original, family, ids);
		addCitation(alias, row.normalized, family, ids);
	}
	return { neutral, parallel, alias };
}

function lookupFamilies(index: FamilyIndex, value: string): Map<string, number[]> | undefined {
	const normalized = normalizeCitation(value);
	if (!normalized) return undefined;
	return index.get(normalized) ?? index.get(compactCitation(value));
}

function citationParts(value: string): string[] {
	const parts = value.split(/\s*(?:\n|;|\|)\s*/).map((part) => part.trim()).filter(Boolean);
	return parts.length > 1 ? parts : [];
}

function resolveField(
	value: string,
	matchedBy: CitationMatchMethod,
	index: FamilyIndex,
	sourceRow: number,
): CourseCaseResolution | null {
	const whole = lookupFamilies(index, value);
	if (whole) {
		const families = [...whole.values()];
		const judgmentIds = families.flat().sort((a, b) => a - b);
		if (families.length > 1) {
			return {
				status: "ambiguous",
				sourceRow,
				sourceCitation: value.trim(),
				matchedBy,
				judgmentIds,
				reason: "citation matches more than one case",
			};
		}
		return { status: "matched", sourceRow, sourceCitation: value.trim(), matchedBy, judgmentIds };
	}
	const parts = citationParts(value);
	if (parts.length === 0) return null;
	const found: number[][] = [];
	let missed = 0;
	for (const part of parts) {
		const families = lookupFamilies(index, part);
		if (!families) {
			missed += 1;
			continue;
		}
		if (families.size > 1) {
			return {
				status: "ambiguous",
				sourceRow,
				sourceCitation: value.trim(),
				matchedBy,
				judgmentIds: [...families.values()].flat().sort((a, b) => a - b),
				reason: "a citation in the cell matches more than one case",
			};
		}
		found.push([...families.values()][0] ?? []);
	}
	if (found.length === 0) return null;
	if (missed > 0) {
		return {
			status: "ambiguous",
			sourceRow,
			sourceCitation: value.trim(),
			matchedBy,
			judgmentIds: [...new Set(found.flat())].sort((a, b) => a - b),
			reason: "only some citations in the cell matched a judgment",
		};
	}
	const unique = new Set(found.map((ids) => ids.join(",")));
	if (unique.size > 1) {
		return {
			status: "ambiguous",
			sourceRow,
			sourceCitation: value.trim(),
			matchedBy,
			judgmentIds: [...new Set(found.flat())].sort((a, b) => a - b),
			reason: "citations in the cell match different cases",
		};
	}
	return {
		status: "matched",
		sourceRow,
		sourceCitation: value.trim(),
		matchedBy,
		judgmentIds: found[0] ?? [],
	};
}

export function resolveCourseCaseRow(
	row: CourseCaseInputRow,
	indexes: ReturnType<typeof buildCitationIndex>,
): CourseCaseResolution {
	const fields: Array<{ value: string | null; matchedBy: CitationMatchMethod; index: FamilyIndex }> = [
		{ value: row.neutralCitation, matchedBy: "neutral_citation", index: indexes.neutral },
		{ value: row.parallelCitation, matchedBy: "parallel_citation", index: indexes.parallel },
		{ value: row.citationAlias, matchedBy: "citation_alias", index: indexes.alias },
	];
	let sawValue = false;
	let firstCitation = "";
	for (const field of fields) {
		const value = field.value?.trim();
		if (!value) continue;
		sawValue = true;
		if (!firstCitation) firstCitation = value;
		const resolved = resolveField(value, field.matchedBy, field.index, row.sourceRow);
		if (resolved) return resolved;
	}
	if (!sawValue) {
		return { status: "unmatched", sourceRow: row.sourceRow, sourceCitation: "", reason: "no citation value" };
	}
	return { status: "unmatched", sourceRow: row.sourceRow, sourceCitation: firstCitation, reason: "no judgment match" };
}

export function resolveCourseCases(rows: CourseCaseInputRow[], catalog: CitationCatalog): CourseCaseResolution[] {
	const indexes = buildCitationIndex(catalog);
	return rows.map((row) => resolveCourseCaseRow(row, indexes));
}

export const EMPTY_COURSE_CASE_LIST_MESSAGE =
	"Refusing to replace the course case list because the workbook has no judgments to store. Existing course_judgments rows were not changed.";

/** `--apply` must not delete a stored list when the sheet resolves to nothing, even with `--allow-partial`. */
export function assertCourseCasePlanWritable(plan: CourseCaseLoadPlan): void {
	if (plan.inserts.length === 0) {
		throw new Error(EMPTY_COURSE_CASE_LIST_MESSAGE);
	}
}

export interface CourseJudgmentWriteClient {
	deleteMany(args: { where: { courseCode: string } }): Promise<unknown>;
	createMany(args: {
		data: Array<{
			courseCode: string;
			judgmentId: number;
			sourceCitation: string;
			matchedBy: CitationMatchMethod;
			sourceRow: number;
		}>;
	}): Promise<unknown>;
}

interface CourseImportTransaction {
	courseJudgment: CourseJudgmentWriteClient;
	course: {
		updateMany(args: {
			where: { code: string; version: number; restrictCases: true };
			data: { version: { increment: number } };
		}): Promise<{ count: number }>;
	};
}

/**
 * Replace one course's rows. The empty-plan guard runs before the transaction,
 * so a header-only sheet cannot delete the current list.
 */
export async function commitCourseCaseLoad(
	db: {
		$transaction(fn: (tx: CourseImportTransaction) => Promise<void>): Promise<void>;
	},
	courseCode: string,
	plan: CourseCaseLoadPlan,
	options: { allowPartial: boolean; version: number },
): Promise<void> {
	const problems = plan.unmatched.length + plan.ambiguous.length;
	if (problems > 0 && !options.allowPartial) {
		throw new Error("Refusing to write because some rows are unmatched or ambiguous. Fix the sheet or mapping, or pass --allow-partial to store the unique matches only.");
	}
	assertCourseCasePlanWritable(plan);
	await db.$transaction(async (tx) => {
		const result = await tx.course.updateMany({
			where: { code: courseCode, version: options.version, restrictCases: true },
			data: { version: { increment: 1 } },
		});
		if (!result.count) throw new CourseVersionConflict("Course changed. Reload and preview again.");
		await tx.courseJudgment.deleteMany({ where: { courseCode } });
		for (let offset = 0; offset < plan.inserts.length; offset += 500) {
			await tx.courseJudgment.createMany({
				data: plan.inserts.slice(offset, offset + 500).map((row) => ({
					courseCode,
					judgmentId: row.judgmentId,
					sourceCitation: row.sourceCitation,
					matchedBy: row.matchedBy,
					sourceRow: row.sourceRow,
				})),
			});
		}
	});
}

export class CourseVersionConflict extends Error {}

export function planCourseCaseLoad(resolutions: CourseCaseResolution[]): CourseCaseLoadPlan {
	const matched = resolutions.filter((row): row is Extract<CourseCaseResolution, { status: "matched" }> => row.status === "matched");
	const unmatched = resolutions.filter((row): row is Extract<CourseCaseResolution, { status: "unmatched" }> => row.status === "unmatched");
	const ambiguous = resolutions.filter((row): row is Extract<CourseCaseResolution, { status: "ambiguous" }> => row.status === "ambiguous");
	const seen = new Map<number, number>();
	const duplicateJudgmentIds: number[] = [];
	const inserts: CourseCaseInsert[] = [];
	const ordered = [...matched].sort((a, b) => a.sourceRow - b.sourceRow);
	for (const row of ordered) {
		for (const judgmentId of row.judgmentIds) {
			const previous = seen.get(judgmentId);
			if (previous !== undefined) {
				if (!duplicateJudgmentIds.includes(judgmentId)) duplicateJudgmentIds.push(judgmentId);
				continue;
			}
			seen.set(judgmentId, row.sourceRow);
			inserts.push({
				judgmentId,
				sourceRow: row.sourceRow,
				sourceCitation: row.sourceCitation,
				matchedBy: row.matchedBy,
			});
		}
	}
	return { matched, unmatched, ambiguous, inserts, duplicateJudgmentIds };
}

export interface ResolvedCourseCaseColumns {
	neutralCitation?: number;
	parallelCitation?: number;
	citationAlias?: number;
	headers: string[];
}

export function resolveCourseCaseColumns(headers: string[], mapping: CourseCaseColumnMapping): ResolvedCourseCaseColumns {
	const normalized = headers.map((header) => header.trim().toLowerCase());
	const find = (names: string[] | undefined): number | undefined => {
		if (!names) return undefined;
		for (const name of names) {
			const index = normalized.indexOf(name.trim().toLowerCase());
			if (index >= 0) return index + 1;
		}
		return undefined;
	};
	const resolved: ResolvedCourseCaseColumns = {
		neutralCitation: find(mapping.columns.neutralCitation),
		parallelCitation: find(mapping.columns.parallelCitation),
		citationAlias: find(mapping.columns.citationAlias),
		headers,
	};
	if (
		resolved.neutralCitation === undefined
		&& resolved.parallelCitation === undefined
		&& resolved.citationAlias === undefined
	) {
		const found = headers.map((header) => header.trim()).filter(Boolean);
		throw new Error(
			`No citation column matched. Headers: ${found.join(", ") || "(none)"}. Edit the mapping file so columns lists the real header names.`,
		);
	}
	return resolved;
}

function sheetFromMapping(workbook: Workbook, mapping: CourseCaseColumnMapping) {
	const sheet = mapping.sheet ?? 1;
	return typeof sheet === "number" ? workbook.worksheets[sheet - 1] : workbook.getWorksheet(sheet);
}

/** Keep line breaks so a cell can hold more than one citation. Collapse spaces inside each line only. */
export function citationCellText(value: string): string | null {
	const text = value
		.replace(/\r\n/g, "\n")
		.replace(/\r/g, "\n")
		.replace(/[^\S\n]+/g, " ")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.join("\n");
	return text.length > 0 ? text : null;
}

/** Read citation cells by the configured headers. Formula cells are not executed. */
export async function readCourseCaseWorkbook(
	data: ArrayBuffer | Buffer,
	mapping: CourseCaseColumnMapping = DEFAULT_COURSE_CASE_COLUMN_MAPPING,
): Promise<{ headers: string[]; columns: ResolvedCourseCaseColumns; rows: CourseCaseInputRow[] }> {
	const { default: ExcelJS } = await import("exceljs");
	const workbook = new ExcelJS.Workbook();
	const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
	await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
	const sheet = sheetFromMapping(workbook, mapping);
	if (!sheet) throw new Error("The workbook has no worksheet at the configured sheet.");
	const headerRowNumber = mapping.headerRow ?? 1;
	const headerRow = sheet.getRow(headerRowNumber);
	const headers: string[] = [];
	headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
		headers[col - 1] = cell.text.trim();
	});
	const columns = resolveCourseCaseColumns(headers, mapping);
	const rows: CourseCaseInputRow[] = [];
	for (let number = headerRowNumber + 1; number <= sheet.rowCount; number += 1) {
		const sheetRow = sheet.getRow(number);
		let occupied = false;
		sheetRow.eachCell({ includeEmpty: false }, (cell) => {
			if (cell.text.trim()) occupied = true;
		});
		if (!occupied) continue;
		const text = (col: number | undefined) => (col ? citationCellText(sheetRow.getCell(col).text) : null);
		rows.push({
			sourceRow: number,
			neutralCitation: text(columns.neutralCitation),
			parallelCitation: text(columns.parallelCitation),
			citationAlias: text(columns.citationAlias),
		});
	}
	return { headers: headers.filter((header) => header !== undefined), columns, rows };
}
