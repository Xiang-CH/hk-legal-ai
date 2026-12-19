import assert from "node:assert/strict";
import { test } from "node:test";
import {
	citationCellText,
	commitCourseCaseLoad,
	EMPTY_COURSE_CASE_LIST_MESSAGE,
	normalizeCitation,
	parseCourseCaseColumnMapping,
	planCourseCaseLoad,
	readCourseCaseWorkbook,
	resolveCourseCaseColumns,
	resolveCourseCases,
	type CitationCatalog,
	type CourseCaseInputRow,
} from "../../src/lib/course-cases";

// Synthetic catalog for the resolver. These are not HKU Civil Procedure cases.
const catalog: CitationCatalog = {
	judgments: [
		{ id: 1, neutralCitation: "[2020] HKCFI 100", courtName: "HKCFI", year: 2020, number: 100 },
		{ id: 2, neutralCitation: "[2020] HKCFI 100", courtName: "HKCFI", year: 2020, number: 100 },
		{ id: 3, neutralCitation: "[2019] HKCA 5", courtName: "HKCA", year: 2019, number: 5 },
		{ id: 4, neutralCitation: "[2018] HKCA 1", courtName: "HKCA", year: 2018, number: 1 },
		{ id: 5, neutralCitation: "[2018] HKCA 2", courtName: "HKCA", year: 2018, number: 2 },
	],
	parallelCitations: [
		{ judgmentId: 3, citation: "(2019) 22 HKCFAR 9" },
		{ judgmentId: 1, citation: "[2020] 1 HKC 10" },
	],
	aliases: [
		{ judgmentId: 4, original: "Chan v Wong", normalized: "CHAN V WONG" },
		{ judgmentId: 5, original: "Chan v Wong", normalized: "CHAN V WONG" },
		{ judgmentId: 3, original: "Re Pacific Ltd", normalized: "RE PACIFIC LTD" },
	],
};

function row(sourceRow: number, fields: Partial<CourseCaseInputRow>): CourseCaseInputRow {
	return {
		sourceRow,
		neutralCitation: null,
		parallelCitation: null,
		citationAlias: null,
		...fields,
	};
}

test("citation normalization collapses spacing around brackets and slashes", () => {
	assert.equal(normalizeCitation("  [ 2020 ]  HKCFI   100 "), "[2020] HKCFI 100");
	assert.equal(normalizeCitation("facv 1 / 2020"), "FACV 1/2020");
});

test("neutral citations match a case family, including the other language row", () => {
	const [resolved] = resolveCourseCases([
		row(2, { neutralCitation: "[ 2020 ] HKCFI 100" }),
	], catalog);
	assert.equal(resolved?.status, "matched");
	if (resolved?.status !== "matched") return;
	assert.equal(resolved.matchedBy, "neutral_citation");
	assert.deepEqual(resolved.judgmentIds, [1, 2]);
});

test("parallel citations and aliases are used only after a neutral miss", () => {
	const [parallel, alias, neutralWins] = resolveCourseCases([
		row(3, { parallelCitation: "(2019) 22 HKCFAR 9" }),
		row(4, { citationAlias: "re pacific ltd" }),
		row(5, { neutralCitation: "[2019] HKCA 5", parallelCitation: "[2020] 1 HKC 10" }),
	], catalog);
	assert.equal(parallel?.status, "matched");
	assert.equal(alias?.status, "matched");
	assert.equal(neutralWins?.status, "matched");
	if (parallel?.status !== "matched" || alias?.status !== "matched" || neutralWins?.status !== "matched") return;
	assert.equal(parallel.matchedBy, "parallel_citation");
	assert.deepEqual(parallel.judgmentIds, [3]);
	assert.equal(alias.matchedBy, "citation_alias");
	assert.deepEqual(alias.judgmentIds, [3]);
	assert.equal(neutralWins.matchedBy, "neutral_citation");
	assert.deepEqual(neutralWins.judgmentIds, [3]);
});

test("ambiguous and unmatched rows are reported and not inserted", () => {
	const resolutions = resolveCourseCases([
		row(6, { citationAlias: "Chan v Wong" }),
		row(7, { neutralCitation: "[1999] HKCFI 1" }),
		row(8, {}),
		row(9, { neutralCitation: "[2019] HKCA 5; [1999] HKCFI 1" }),
	], catalog);
	assert.equal(resolutions[0]?.status, "ambiguous");
	assert.equal(resolutions[1]?.status, "unmatched");
	assert.equal(resolutions[2]?.status, "unmatched");
	assert.equal(resolutions[2]?.reason, "no citation value");
	assert.equal(resolutions[3]?.status, "ambiguous");
	const plan = planCourseCaseLoad(resolutions);
	assert.equal(plan.inserts.length, 0);
	assert.equal(plan.ambiguous.length, 2);
	assert.equal(plan.unmatched.length, 2);
});

test("duplicate spreadsheet rows keep the earliest judgment assignment", () => {
	const plan = planCourseCaseLoad(resolveCourseCases([
		row(10, { neutralCitation: "[2020] HKCFI 100" }),
		row(4, { parallelCitation: "[2020] 1 HKC 10" }),
	], catalog));
	assert.deepEqual(plan.duplicateJudgmentIds, [1, 2]);
	assert.deepEqual(plan.inserts.map((row) => row.sourceRow), [4, 4]);
	assert.deepEqual(plan.inserts.map((row) => row.judgmentId), [1, 2]);
});

test("column mapping uses configured headers and reports the sheet headers when none match", async () => {
	assert.throws(
		() => resolveCourseCaseColumns(["Case name", "Year"], {
			columns: { neutralCitation: ["Neutral Citation"] },
		}),
		/Headers: Case name, Year/,
	);
	const mapping = parseCourseCaseColumnMapping({
		headerRow: 1,
		columns: { neutralCitation: ["Case cite"] },
	});
	const ExcelJS = (await import("exceljs")).default;
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet("Fixture");
	sheet.addRow(["Case cite", "Note"]);
	sheet.addRow(["[2020] HKCFI 100", "synthetic fixture, not a CP case"]);
	sheet.addRow(["", ""]);
	const file = await workbook.xlsx.writeBuffer();
	const read = await readCourseCaseWorkbook(Buffer.from(file), mapping);
	assert.equal(read.columns.neutralCitation, 1);
	assert.equal(read.rows.length, 1);
	assert.equal(read.rows[0]?.neutralCitation, "[2020] HKCFI 100");
	const [resolved] = resolveCourseCases(read.rows, catalog);
	assert.equal(resolved?.status, "matched");
});

test("newline-separated citations in one cell stay separate until they are matched", async () => {
	const joined = citationCellText("[2020] HKCFI 100\n[ 2020 ]   HKCFI   100");
	assert.equal(joined, "[2020] HKCFI 100\n[ 2020 ] HKCFI 100");
	const ExcelJS = (await import("exceljs")).default;
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet("Fixture");
	sheet.addRow(["Neutral Citation"]);
	sheet.getCell("A2").value = "[2020] HKCFI 100\n[ 2020 ]   HKCFI   100";
	const file = await workbook.xlsx.writeBuffer();
	const read = await readCourseCaseWorkbook(Buffer.from(file));
	assert.equal(read.rows[0]?.neutralCitation, "[2020] HKCFI 100\n[ 2020 ] HKCFI 100");
	const [resolved] = resolveCourseCases(read.rows, catalog);
	assert.equal(resolved?.status, "matched");
	if (resolved?.status !== "matched") return;
	assert.deepEqual(resolved.judgmentIds, [1, 2]);
});

// Fixture only. Not an HKU Civil Procedure case.
async function headerOnlyPlan() {
	const ExcelJS = (await import("exceljs")).default;
	const workbook = new ExcelJS.Workbook();
	const sheet = workbook.addWorksheet("Fixture");
	sheet.addRow(["Neutral Citation"]);
	const file = await workbook.xlsx.writeBuffer();
	const read = await readCourseCaseWorkbook(Buffer.from(file));
	assert.equal(read.rows.length, 0);
	return planCourseCaseLoad(resolveCourseCases(read.rows, catalog));
}

function storedCourseList() {
	const existing = [{
		courseCode: "cp",
		judgmentId: 42,
		sourceCitation: "[2099] HKTEST 1",
		matchedBy: "neutral_citation" as const,
		sourceRow: 2,
	}];
	let deleteCalls = 0;
	const db = {
		async $transaction(fn: (tx: {
			course: { updateMany(): Promise<{ count: number }> };
			courseJudgment: {
				deleteMany(args: { where: { courseCode: string } }): Promise<unknown>;
				createMany(args: { data: unknown[] }): Promise<unknown>;
			};
		}) => Promise<void>) {
			await fn({
				course: { async updateMany() { throw new Error("Empty imports must not change the course version"); } },
				courseJudgment: {
					async deleteMany() {
						deleteCalls += 1;
						existing.splice(0, existing.length);
					},
					async createMany() {
						throw new Error("createMany should not run");
					},
				},
			});
		},
	};
	return { existing, db, deleteCount: () => deleteCalls };
}

for (const allowPartial of [false, true]) {
	test(`header-only workbook does not delete the stored course list${allowPartial ? " when --allow-partial is set" : ""}`, async () => {
		const plan = await headerOnlyPlan();
		assert.equal(plan.inserts.length, 0);
		const stored = storedCourseList();
		await assert.rejects(
			() => commitCourseCaseLoad(stored.db, "cp", plan, { allowPartial, version: 1 }),
			new RegExp(EMPTY_COURSE_CASE_LIST_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
		);
		assert.equal(stored.deleteCount(), 0);
		assert.deepEqual(stored.existing, [{
			courseCode: "cp",
			judgmentId: 42,
			sourceCitation: "[2099] HKTEST 1",
			matchedBy: "neutral_citation",
			sourceRow: 2,
		}]);
	});
}

test("numeric sheet mappings follow tab order even after deleting the first worksheet", async () => {
	const ExcelJS = (await import("exceljs")).default;
	const book = new ExcelJS.Workbook();
	const removed = book.addWorksheet("Removed");
	for (const name of ["First", "Second"]) {
		const sheet = book.addWorksheet(name);
		sheet.addRow(["Neutral Citation"]);
		sheet.addRow([name]);
	}
	book.removeWorksheet(removed.id);
	const data = Buffer.from(await book.xlsx.writeBuffer());
	const columns = { neutralCitation: ["Neutral Citation"] };
	assert.equal((await readCourseCaseWorkbook(data)).rows[0].neutralCitation, "First");
	for (const sheet of [2, "Second"]) {
		const result = await readCourseCaseWorkbook(data, { sheet, columns });
		assert.equal(result.rows[0].neutralCitation, "Second");
	}
});
