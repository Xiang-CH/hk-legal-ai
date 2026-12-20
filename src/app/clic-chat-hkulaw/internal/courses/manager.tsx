"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Download,
  FileSpreadsheet,
  Plus,
  Settings2,
  Upload,
} from "lucide-react";
import { adminFetch } from "@/lib/content-admin/response";
import { APP_BASE_PATH } from "@/lib/routes";
import type {
  AdminCourse,
  Preview,
  StoredCase,
} from "@/lib/content-admin/courses";

const endpoint = APP_BASE_PATH + "/api/internal/content/courses";
const primary =
  "inline-flex items-center justify-center gap-2 rounded-lg bg-teal-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-900 disabled:opacity-40";
const secondary =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40";
const panel = "rounded-xl border border-neutral-200 bg-white shadow-sm";
const field =
  "mt-2 block w-full rounded-lg border bg-white px-3 py-2.5 text-base disabled:bg-neutral-100";
const empty: AdminCourse = {
  code: "",
  label: "",
  enabled: false,
  restrictCases: true,
  version: 0,
  count: 0,
};

export default function CourseManager({
  token,
  onExpired,
}: {
  token: string;
  onExpired: () => void;
}) {
  const [courses, setCourses] = useState<AdminCourse[] | null>(null);
  const [editing, setEditing] = useState<AdminCourse | null>(null);
  const [detail, setDetail] = useState<{
    course: AdminCourse;
    cases: StoredCase[];
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState<Preview | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  async function request<T>(init?: RequestInit, query = ""): Promise<T> {
    const signal = lifetime.current?.signal;
    signal?.throwIfAborted();
    const response = await adminFetch(endpoint + query, token, {
      signal,
      ...init,
      cache: "no-store",
    });
    signal?.throwIfAborted();
    if (response.status === 401) onExpired();
    const data = await response.json().catch(() => null);
    if (!response.ok || !data)
      throw new Error(
        data?.error ?? "Could not load course data. Retry or reload the page.",
      );
    return data;
  }
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setCourses(await request<AdminCourse[]>());
  }
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    request<AdminCourse[]>()
      .then((data) => {
        if (!controller.signal.aborted) setCourses(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => {
      controller.abort();
    };
    // Only restore the catalog when this authenticated view mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function reset() {
    setEditing(null);
    setDetail(null);
    setFile(null);
    setPreview(null);
    setError("");
    setNotice("");
  }
  function save(course: AdminCourse) {
    void run(async () => {
      await request({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(course),
      });
      reset();
      setNotice(
        course.version
          ? `${course.label} updated. ${course.enabled ? "Visible to students." : "Hidden from students."}`
          : `${course.label} created. ${course.restrictCases ? "Import a case list, then enable the course." : "Enable it when you are ready."}`,
      );
      await refresh();
    });
  }
  function showList(course: AdminCourse) {
    void run(async () =>
      setDetail({
        course,
        cases: await request<StoredCase[]>(
          undefined,
          "?code=" + encodeURIComponent(course.code),
        ),
      }),
    );
  }
  function upload(course: AdminCourse, workbook: File, digest?: string) {
    void run(async () => {
      const body = new FormData();
      body.set("file", workbook);
      body.set("code", course.code);
      body.set("version", String(course.version));
      if (!digest) {
        setFile(workbook);
        setPreview(null);
        setPreview(await request<Preview>({ method: "PUT", body }));
        return;
      }
      body.set("digest", digest);
      const result = await request<{ count: number }>({ method: "PUT", body });
      reset();
      setNotice(
        `Imported ${result.count} judgments for ${course.label}. ${course.enabled ? "The new list is live." : "Enable the course to make it available."}`,
      );
      await refresh();
    });
  }
  return (
    <div className="pb-10 text-sm">
      {(editing || detail) && (
        <button
          disabled={busy}
          className="mb-4 flex items-center gap-2 font-medium text-teal-800"
          onClick={reset}
        >
          <ArrowLeft size={16} /> All courses
        </button>
      )}
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-red-900"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mb-4 flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 p-4 text-teal-900"
        >
          <Check size={18} />
          {notice}
        </p>
      )}
      <fieldset disabled={busy} className="min-w-0">
        {editing ? (
          <form
            className={panel + " max-w-2xl space-y-5 p-6"}
            onSubmit={(e) => {
              e.preventDefault();
              save(editing);
            }}
          >
            <h2 className="text-xl font-semibold">
              {editing.version ? "Edit course" : "New course"}
            </h2>
            <div className="grid gap-4 sm:grid-cols-[1fr_150px]">
              <label className="font-medium">
                Course name
                <input
                  required
                  maxLength={80}
                  className={field}
                  placeholder="Criminal Procedure"
                  value={editing.label}
                  onChange={(e) =>
                    setEditing({ ...editing, label: e.target.value })
                  }
                />
              </label>
              <label className="font-medium">
                Code
                <input
                  required
                  pattern="[a-z][a-z0-9\-]{0,30}"
                  maxLength={31}
                  title="Start with a letter. Use lowercase letters, digits or hyphens."
                  className={field}
                  disabled={!!editing.version}
                  placeholder="crim"
                  value={editing.code}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      code: e.target.value.toLowerCase(),
                    })
                  }
                />
              </label>
            </div>
            <fieldset
              disabled={
                ["cle", "cp"].includes(editing.code) && !!editing.version
              }
            >
              <legend className="mb-2 font-medium">Case search</legend>
              {[true, false].map((restricted) => (
                <label
                  key={String(restricted)}
                  className={
                    "mb-2 flex items-start gap-3 rounded-lg border p-4 " +
                    (editing.restrictCases === restricted
                      ? "border-teal-600 bg-teal-50"
                      : "")
                  }
                >
                  <input
                    type="radio"
                    name="scope"
                    className="mt-1 accent-teal-800"
                    checked={editing.restrictCases === restricted}
                    onChange={() =>
                      setEditing({
                        ...editing,
                        restrictCases: restricted,
                        enabled:
                          restricted && !editing.count
                            ? false
                            : editing.enabled,
                      })
                    }
                  />
                  <span>
                    <strong>
                      {restricted ? "Prescribed list" : "Full database"}
                    </strong>
                    <span className="mt-1 block text-neutral-600">
                      {restricted
                        ? "Search only the judgments you import for this course."
                        : "Search all judgments in the database."}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="text-neutral-500">
              {!editing.version
                ? "New courses are hidden until you enable them."
                : editing.restrictCases && !editing.count
                  ? "Import a list before enabling this course."
                  : "Changes apply to new requests immediately."}
            </p>
            <div className="flex gap-2">
              <button className={primary}>
                {editing.version ? "Save changes" : "Create course"}
              </button>
              <button type="button" className={secondary} onClick={reset}>
                Cancel
              </button>
            </div>
          </form>
        ) : detail ? (
          <section className={panel + " p-5 sm:p-6"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">
                {detail.course.label} · Case list
              </h2>
              <a
                href={APP_BASE_PATH + "/case-list-template.xlsx"}
                download
                className="flex items-center gap-2 text-teal-800"
              >
                <Download size={16} />
                Download template
              </a>
            </div>
            <div className="my-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed border-teal-300 bg-teal-50/60 p-5">
              <div>
                <p className="flex items-center gap-2 font-medium">
                  <FileSpreadsheet size={18} />
                  {file?.name ?? "Upload an Excel workbook"}
                </p>
                <p className="mt-1 text-xs text-neutral-600">
                  First sheet · Neutral Citation, Parallel Citation or Citation
                  Alias · .xlsx up to 4 MB
                </p>
              </div>
              <label
                className={
                  primary + " relative cursor-pointer focus-within:ring-2"
                }
              >
                <Upload size={16} />
                {file ? "Change file" : "Choose file"}
                <input
                  aria-label="Upload case workbook"
                  className="absolute inset-0 w-full cursor-pointer opacity-0"
                  type="file"
                  accept=".xlsx"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) upload(detail.course, f);
                  }}
                />
              </label>
            </div>
            {busy && <p role="status">Processing workbook…</p>}
            {preview && file ? (
              <Review
                preview={preview}
                current={detail.cases.length}
                onConfirm={() => upload(detail.course, file, preview.digest)}
              />
            ) : (
              <>
                <h3 className="mb-3 font-semibold">
                  Current list · {detail.cases.length} judgments
                </h3>
                {detail.cases.length ? (
                  <div className="overflow-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr>
                          {[
                            "Source row",
                            "Citation",
                            "Matched by",
                            "Judgment ID",
                          ].map((v) => (
                            <th className="p-3" key={v}>
                              {v}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.cases.map((c) => (
                          <tr key={c.judgmentId} className="border-t">
                            {[
                              c.sourceRow,
                              c.sourceCitation,
                              c.matchedBy.replaceAll("_", " "),
                              c.judgmentId,
                            ].map((v, i) => (
                              <td key={i} className="p-3">
                                {v}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-neutral-500">
                    No judgments yet. Choose a file to preview matches before
                    importing.
                  </p>
                )}
              </>
            )}
          </section>
        ) : !courses ? (
          <p>{error ? "Reload to try again." : "Loading courses…"}</p>
        ) : (
          <section className={panel}>
            <div className="flex items-center justify-between gap-3 border-b p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <BookOpen size={20} className="text-teal-800" /> Courses{" "}
                <span className="text-sm font-normal text-neutral-500">
                  ({courses.length})
                </span>
              </h2>
              <button
                className={primary}
                onClick={() => {
                  reset();
                  setEditing(empty);
                }}
              >
                <Plus size={16} />
                New course
              </button>
            </div>
            {courses.map((c) => (
              <article
                key={c.code}
                className="grid items-center gap-4 border-b p-5 last:border-0 md:grid-cols-[minmax(0,1fr)_165px_100px_270px]"
              >
                <div className="min-w-0">
                  <span className="text-xs font-semibold tracking-wider text-teal-800">
                    {c.code.toUpperCase()}
                  </span>
                  <h3 className="break-words text-base font-semibold">
                    {c.label}
                  </h3>
                </div>
                <div>
                  {c.restrictCases ? "Prescribed list" : "Full database"}
                  <p className="mt-1 text-xs text-neutral-500">
                    {c.restrictCases ? c.count + " judgments" : "All judgments"}
                  </p>
                </div>
                <span
                  className={
                    "w-fit rounded-full px-3 py-1 text-xs font-medium " +
                    (c.enabled
                      ? "bg-teal-50 text-teal-800"
                      : "bg-neutral-100 text-neutral-600")
                  }
                >
                  {c.enabled ? "Enabled" : "Hidden"}
                </span>
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  {c.restrictCases && (
                    <button className={secondary} onClick={() => showList(c)}>
                      Case list
                    </button>
                  )}
                  <button
                    className={secondary}
                    onClick={() => {
                      reset();
                      setEditing(c);
                    }}
                  >
                    <Settings2 size={14} />
                    Edit
                  </button>
                  <button
                    disabled={!c.enabled && c.restrictCases && !c.count}
                    className={secondary}
                    onClick={() => save({ ...c, enabled: !c.enabled })}
                  >
                    {c.enabled ? "Disable" : "Enable"}
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}
      </fieldset>
    </div>
  );
}

function Review({
  preview,
  current,
  onConfirm,
}: {
  preview: Preview;
  current: number;
  onConfirm: () => void;
}) {
  const blocked =
    preview.rows.some((r) => r.status !== "matched") || !preview.total;
  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {["matched", "unmatched", "ambiguous", "duplicates"].map((k) => (
          <div key={k} className="rounded-lg bg-neutral-50 px-4 py-3">
            <p className="text-xs capitalize text-neutral-500">{k}</p>
            <strong className="text-xl">
              {k === "duplicates"
                ? preview.duplicates.length
                : preview.rows.filter((r) => r.status === k).length}
            </strong>
          </div>
        ))}
      </div>
      <div className="max-h-64 overflow-auto">
        <table className="w-full text-left">
          <thead className="sticky top-0 bg-white">
            <tr>
              {["Row", "Citation", "Result", "Details"].map((k) => (
                <th key={k} className="px-3 py-2">
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.map((r) => (
              <tr key={r.sourceRow} className="border-t">
                <td className="p-3">{r.sourceRow}</td>
                <td className="p-3">{r.sourceCitation || "—"}</td>
                <td
                  className={
                    "p-3 font-medium capitalize " +
                    (r.status === "matched"
                      ? "text-teal-800"
                      : "text-amber-800")
                  }
                >
                  {r.status}
                </td>
                <td className="p-3">
                  {r.status === "matched"
                    ? r.matchedBy.replaceAll("_", " ") +
                      " · ID " +
                      r.judgmentIds.join(", ")
                    : r.reason}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p>
          {blocked
            ? "Resolve all flagged rows and upload again. No changes made."
            : `Replace ${current} judgments with ${preview.total} unique judgments. Duplicates are skipped.`}
        </p>
        <button disabled={blocked} className={primary} onClick={onConfirm}>
          Confirm import
        </button>
      </div>
    </div>
  );
}
