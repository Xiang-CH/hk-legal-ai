import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { authorize, ContentError, failure } from "@/lib/content-admin/auth";
import { courseInput } from "@/lib/content-admin/courses";
import { prisma } from "@/lib/prisma";
import { loadCitationCatalog } from "@/lib/course-catalog";
import {
  planCourseCaseLoad,
  readCourseCaseWorkbook,
  commitCourseCaseLoad,
  CourseVersionConflict,
  resolveCourseCases,
} from "@/lib/course-cases";

const json = (value: unknown) =>
  Response.json(value, { headers: { "Cache-Control": "no-store" } });
const conflict = () =>
  new ContentError("Course changed. Reload the dashboard and try again.", 409);

export async function GET(req: Request) {
  try {
    await authorize(req);
    const code = new URL(req.url).searchParams.get("code");
    if (code)
      return json(
        await prisma.courseJudgment.findMany({
          where: { courseCode: code },
          select: {
            sourceCitation: true,
            sourceRow: true,
            judgmentId: true,
            matchedBy: true,
          },
          orderBy: [{ sourceRow: "asc" }, { judgmentId: "asc" }],
        }),
      );
    const courses = await prisma.course.findMany({ orderBy: { code: "asc" } });
    const counts = await prisma.courseJudgment.groupBy({
      by: ["courseCode"],
      _count: true,
    });
    return json(
      courses.map((c) => ({
        ...c,
        count: counts.find((x) => x.courseCode === c.code)?._count ?? 0,
      })),
    );
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await authorize(req);
    const { code, version, ...fields } = courseInput.parse(await req.json());
    if (
      (code === "cle" && fields.restrictCases) ||
      (code === "cp" && !fields.restrictCases)
    )
      throw new ContentError("Built-in course scopes are fixed.");
    if (!version) {
      const result = await prisma.course.createMany({
        data: [{ code, ...fields, enabled: false }],
        skipDuplicates: true,
      });
      if (!result.count)
        throw new ContentError("This course code is already in use.", 409);
    } else {
      await prisma.$transaction(async (tx) => {
        const result = await tx.course.updateMany({
          where: { code, version },
          data: { ...fields, version: { increment: 1 } },
        });
        if (!result.count) throw conflict();
        if (
          fields.enabled &&
          fields.restrictCases &&
          !(await tx.courseJudgment.count({ where: { courseCode: code } }))
        )
          throw new ContentError(
            "Import a case list before enabling this course.",
          );
      });
    }
    return json({ code });
  } catch (e) {
    return failure(e);
  }
}

async function parseFile(file: File) {
  if (!file.name.toLowerCase().endsWith(".xlsx") || file.size > 4000000)
    throw new ContentError("Choose an .xlsx file up to 4 MB.");
  const data = await file.arrayBuffer();
  try {
    let size = 0,
      entries = 0;
    unzipSync(new Uint8Array(data), {
      filter(entry) {
        size += entry.originalSize;
        if (size > 32000000 || ++entries > 300) throw new Error();
        return false;
      },
    });
    return await readCourseCaseWorkbook(data);
  } catch {
    throw new ContentError(
      "Check the workbook. Use the template headers on the first sheet and keep the expanded file below 32 MB.",
    );
  }
}

export async function PUT(req: Request) {
  try {
    await authorize(req);
    if (Number(req.headers.get("content-length")) > 4100000)
      throw new ContentError("Upload limit is 4 MB.", 413);
    const data = await req.formData();
    const file = data.get("file"),
      code = data.get("code"),
      version = Number(data.get("version"));
    if (
      !(file instanceof File) ||
      typeof code !== "string" ||
      !Number.isInteger(version)
    )
      throw new ContentError("Select a course and workbook.");
    const course = await prisma.course.findUnique({ where: { code } });
    if (!course?.restrictCases || course.version !== version) throw conflict();
    const { rows } = await parseFile(file);
    if (!rows.length || rows.length > 5000)
      throw new ContentError(
        "Provide 1 to 5,000 case rows. The current list was not changed.",
      );
    const resolutions = resolveCourseCases(rows, await loadCitationCatalog());
    const plan = planCourseCaseLoad(resolutions);
    const digest = createHash("sha256")
      .update(JSON.stringify({ code, version, resolutions }))
      .digest("hex");
    if (!data.has("digest"))
      return json({
        rows: resolutions,
        duplicates: plan.duplicateJudgmentIds,
        total: plan.inserts.length,
        digest,
      });
    if (data.get("digest") !== digest)
      throw new ContentError(
        "The matches changed. Preview the workbook again.",
        409,
      );
    if (plan.unmatched.length || plan.ambiguous.length || !plan.inserts.length)
      throw new ContentError("Resolve all flagged rows before importing.");
    await commitCourseCaseLoad(prisma, code, plan, {
      allowPartial: false,
      version,
    });
    return json({ count: plan.inserts.length });
  } catch (e) {
    return failure(e instanceof CourseVersionConflict ? conflict() : e);
  }
}
