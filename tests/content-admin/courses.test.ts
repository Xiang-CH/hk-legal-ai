import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { POST as login } from "../../src/app/clic-chat-hkulaw/api/internal/content/session/route";
import {
  GET,
  POST,
  PUT,
} from "../../src/app/clic-chat-hkulaw/api/internal/content/courses/route";
import { prisma } from "../../src/lib/prisma";
import { getFulltext } from "../../src/lib/judgment-fulltext";
import { enabledCourse } from "../../src/lib/course-store";
import { createGetCaseTool } from "../../src/lib/tools/get-case";
import { OUTSIDE_COURSE_CASE_LIST_ERROR } from "../../src/lib/course";

const connection = process.env.COURSE_ADMIN_TEST_DATABASE_URL;
test(
  "staff preview, guarded replacement, case lookup and course visibility",
  { skip: !connection },
  async (t) => {
    if (
      !connection ||
      !["localhost", "127.0.0.1"].includes(new URL(connection).hostname)
    )
      throw new Error("Use a dedicated local test database.");
    process.env.DATABASE_URL = connection;
    process.env.CLIC_CONTENT_ADMIN_TOKEN = randomUUID();
    const origin = "http://localhost",
      url = origin + "/clic-chat-hkulaw/api/internal/content/courses";
    const code = "test-" + randomUUID().slice(0, 8);
    const id = -Math.floor(Math.random() * 1000000000) - 1;
    const course = {
      code,
      label: "Fixture course",
      restrictCases: true,
      enabled: true,
    };
    assert.equal((await GET(new Request(url))).status, 401);
    // This suite runs only against the dedicated local course test database.
    await prisma.contentAdminLoginLimit.deleteMany({ where: { scope: "shared-dashboard" } });
    const session = await login(
      new Request(url + "/session", {
        method: "POST",
        headers: {
          origin,
          authorization: "Bearer " + process.env.CLIC_CONTENT_ADMIN_TOKEN,
        },
      }),
    );
    assert.equal(session.status, 200);
    assert.equal(session.headers.has("set-cookie"), false);
    const headers = {
      origin,
      authorization: "Bearer " + (await session.json()).token,
    };
    const write = (version: number, enabled = true) =>
      POST(
        new Request(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...course, enabled, version }),
        }),
      );
    assert.equal((await write(0)).status, 200);
    t.after(async () => {
      await prisma.courseJudgment.deleteMany({ where: { courseCode: code } });
      await prisma.course.delete({ where: { code } });
      await prisma.case.deleteMany({ where: { caseAct: code } });
      await prisma.judgment.deleteMany({ where: { courtName: code } });
      await prisma.$disconnect();
    });
    assert.equal(await enabledCourse(code), null);
    assert.equal((await write(0)).status, 409);
    assert.equal((await write(1)).status, 400);
    await prisma.case.create({
      data: {
        id,
        caseAct: code,
        actType: "fixture",
        year: 2024,
        number: 1,
        title: "Test only",
        cjrId: 1,
        cjrDis: 1,
        judgments: {
          create: [1, 2].map((n) => ({
            id: id - n,
            neutralCitation: code + " " + n,
            courtName: code,
            year: 2024,
            number: n,
            date: new Date(),
            languageCode: "en",
            isTranslation: false,
            legalrefUrl: "",
            url: "",
          })),
        },
      },
    });
    async function upload(rows: number[], digest?: string) {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Cases");
      sheet.addRow(["Neutral Citation"]);
      for (const n of rows) sheet.addRow([code + " " + n]);
      const body = new FormData();
      body.set(
        "file",
        new File([new Uint8Array(await book.xlsx.writeBuffer())], "cases.xlsx"),
      );
      body.set("code", code);
      body.set("version", "1");
      if (digest) body.set("digest", digest);
      return PUT(new Request(url, { method: "PUT", body, headers }));
    }
    const invalid = await (await upload([999])).json();
    assert.equal((await upload([999], invalid.digest)).status, 400);
    const preview = await (await upload([1, 1])).json();
    assert.equal(preview.total, 1);
    assert.equal(
      await prisma.courseJudgment.count({ where: { courseCode: code } }),
      0,
    );
    assert.equal((await upload([2], preview.digest)).status, 409);
    assert.equal((await upload([1, 1], preview.digest)).status, 200);
    assert.equal((await upload([1, 1], preview.digest)).status, 409);
    assert.equal((await write(2)).status, 200);
    const scope = await enabledCourse(code);
    assert.deepEqual(scope, { code, label: course.label, restrictCases: true });
    const tool = createGetCaseTool(scope);
    const result = await tool.execute!(
      { action_no: code, reference_direction: "none", reference_limit: 10 },
      { toolCallId: "fixture", messages: [], context: {} },
    );
    assert.ok("cases" in result);
    assert.deepEqual(
      result.cases[0].judgments.map((j) => j.id),
      [id - 1],
    );
    await assert.rejects(
      getFulltext(id - 1, 0, 1, "none", 10, "0", "0", {}, code),
      /Judgment document or requested language not found/,
    );
    const out = await tool.execute!(
      { judgment_id: id - 2, reference_direction: "none", reference_limit: 10 },
      { toolCallId: "fixture", messages: [], context: {} },
    );
    assert.deepEqual(out, { error: OUTSIDE_COURSE_CASE_LIST_ERROR });
    assert.equal((await write(3, false)).status, 200);
    assert.equal(await enabledCourse(code), null);
  },
);
