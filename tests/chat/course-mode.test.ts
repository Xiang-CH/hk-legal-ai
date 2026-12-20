import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyCourseInstructions, caseCourseCode, courseChatApi, courseScope, PRESCRIBED_CASE_LIST_HEADING } from "../../src/lib/course";
import { conversationPrefix } from "../../src/lib/conversations";
import { caseReferenceSql, fulltextSearchSql, judgmentDocumentSql } from "../../src/lib/judgment-fulltext";
import { buildFusionSql } from "../../src/lib/pg-search";
import { routes } from "../../src/lib/routes";
import { createChatTransport } from "../../src/lib/chat-transport";
import { searchPrompt } from "../../src/lib/prompts";

const embedding = [0.1, 0.2];

function judgmentSql(caseCourseCode?: string) {
  return buildFusionSql({
    table: "judgment_chunks",
    query: "striking out",
    opts: { embedding, ...(caseCourseCode === undefined ? {} : { caseCourseCode }) },
    finalSelect: "SELECT c.id",
  });
}

test("unrestricted judgment fusion keeps the HNSW order and ignores a course list", () => {
  const { sql, params } = judgmentSql();
  assert.match(sql, /ORDER BY embedding <=> \$3::halfvec\(3072\)/);
  assert.equal(sql.includes("course_judgments"), false);
  assert.equal(sql.includes("AS MATERIALIZED"), false);
  assert.equal(params.length, 4);
});

test("a restricted judgment search exact-sorts the course subset and filters lexical hits", () => {
  const { sql, params } = judgmentSql("cp");
  assert.match(sql, /vec_filtered AS MATERIALIZED/);
  assert.match(sql, /FROM vec_filtered/);
  assert.match(sql, /ORDER BY dist/);
  assert.match(sql, /course_judgments cj WHERE cj\.course_code = \$5/);
  assert.equal(sql.includes("ORDER BY embedding <=>"), false);
  assert.equal(params.at(-1), "cp");
});

test("an empty course code refuses to search the full judgment corpus", () => {
  assert.throws(() => judgmentSql("  "), /refusing to search the full judgment corpus/);
  assert.throws(() => fulltextSearchSql(""), /refusing to search the full judgment corpus/);
});

test("CLIC topic filter and legislation search stay on the unfiltered vector plan", () => {
  const clic = buildFusionSql({
    table: "clic_chunks",
    query: "tenancy",
    opts: { embedding, topics: ["landlord_tenant"], caseCourseCode: "cp" },
    finalSelect: "SELECT c.id",
  });
  assert.match(clic.sql, /topic = ANY\(\$5\)/);
  assert.match(clic.sql, /ORDER BY embedding <=> \$3::halfvec\(3072\)/);
  assert.equal(clic.sql.includes("course_judgments"), false);

  const legislation = buildFusionSql({
    table: "legislation_chunks",
    query: "order 14",
    opts: { embedding, caseCourseCode: "cp" },
    finalSelect: "SELECT c.id",
  });
  assert.match(legislation.sql, /ORDER BY embedding <=> \$3::halfvec\(3072\)/);
  assert.equal(legislation.sql.includes("course_judgments"), false);
});

test("full-text search keeps HNSW until a course code switches to an exact sort", () => {
  const open = fulltextSearchSql();
  assert.match(open, /keeps HNSW available/);
  assert.match(open, /ORDER BY c\.embedding <=> \$3::halfvec LIMIT 15/);
  assert.equal(open.includes("course_judgments"), false);

  const restricted = fulltextSearchSql("cp");
  assert.match(restricted, /vec_filtered AS MATERIALIZED/);
  assert.match(restricted, /ORDER BY distance, id/);
  assert.equal(restricted.includes("ORDER BY c.embedding <=>"), false);
  assert.equal(restricted.split("course_judgments").length - 1, 2);
  assert.match(restricted, /WHERE c\.language_code=ANY\(\$4\)\n AND c\.judgment_id IN/);
});

test("get_case document and reference SQL hide cases outside the course list", () => {
  assert.equal(judgmentDocumentSql().includes("course_judgments"), false);
  assert.match(judgmentDocumentSql("cp"), /j\.id IN \(SELECT cj\.judgment_id FROM course_judgments cj WHERE cj\.course_code = \$3\)/);
  const openReferences = caseReferenceSql();
  assert.equal(openReferences.includes("course_judgments"), false);
  assert.match(openReferences, /target_id=\$1 AND status='resolved'/);
  const restricted = caseReferenceSql("cp");
  assert.match(restricted, /r\.target_id IN \(SELECT cj\.judgment_id FROM course_judgments cj WHERE cj\.course_code = \$5\)/);
  assert.match(restricted, /r\.source_id IN \(SELECT cj\.judgment_id FROM course_judgments cj WHERE cj\.course_code = \$5\)/);
  assert.equal(restricted.includes("target_id=$1 AND status='resolved')"), false);
});

test("course instructions and routes stay open for CLE and fixed for CP", () => {
  assert.equal(caseCourseCode(courseScope("cle")), undefined);
  assert.equal(caseCourseCode(courseScope("cp")), "cp");
  assert.equal(applyCourseInstructions(undefined, courseScope("cle")), undefined);
  assert.equal(applyCourseInstructions("custom", courseScope("cle")), "custom");
  const cpPrompt = applyCourseInstructions(undefined, courseScope("cp"));
  assert.ok(cpPrompt?.startsWith(searchPrompt));
  assert.equal(cpPrompt?.includes(PRESCRIBED_CASE_LIST_HEADING), true);
  assert.match(cpPrompt ?? "", /Civil Procedure/);
  assert.equal(applyCourseInstructions(cpPrompt, courseScope("cp")), cpPrompt);
  assert.match(applyCourseInstructions("custom notes", courseScope("cp")) ?? "", /custom notes/);
  assert.equal(courseChatApi("cle"), routes.apiChat);
  assert.equal(courseChatApi("cp"), routes.apiChatCp);
  assert.equal(conversationPrefix("cle"), "clic-chat");
  assert.equal(conversationPrefix("cp"), "clic-chat:cp");
});

test("courses share one page while API routes enforce their scopes", () => {
  const legacyCpPage = readFileSync("src/app/clic-chat-hkulaw/cp/page.tsx", "utf8");
  const sharedPage = readFileSync("src/app/clic-chat-hkulaw/c/page.tsx", "utf8");
  const dynamicRoute = readFileSync("src/app/clic-chat-hkulaw/api/chat/[code]/route.ts", "utf8");
  const handler = readFileSync("src/app/clic-chat-hkulaw/api/chat/handler.ts", "utf8");
  const cleRoute = readFileSync("src/app/clic-chat-hkulaw/api/chat/route.ts", "utf8");
  assert.match(legacyCpPage, /new URLSearchParams\(\{ sessionId: id \}\)/);
  assert.doesNotMatch(sharedPage, /course=/);
  assert.ok(dynamicRoute.includes("chatForCourse(req, (await params).code)"));
  assert.ok(handler.includes("await enabledCourse(code)"));
  assert.ok(handler.includes("handleChatRequest(req, scope)"));
  assert.ok(cleRoute.includes('chatForCourse(req, "cle")'));
  const scope = { code: "crim", label: "Criminal Procedure", restrictCases: true };
  assert.equal(courseChatApi(scope.code), routes.apiChat + "/crim");
  assert.equal(caseCourseCode(scope), "crim");
  assert.match(applyCourseInstructions(undefined,scope) ?? "", /Criminal Procedure/);
  assert.equal(caseCourseCode({...scope, restrictCases: false}), undefined);
});

test("cp transport posts to the course route", async () => {
  const transport = createChatTransport(() => false, routes.apiChatCp);
  const previous = globalThis.fetch;
  let seen = "";
  globalThis.fetch = async (input) => {
    seen = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  };
  try {
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: "fixture",
      messageId: undefined,
      messages: [],
      abortSignal: undefined,
      body: { maxSteps: 5 },
    });
    await stream.getReader().read();
    assert.equal(seen, routes.apiChatCp);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a heading alone cannot suppress course instructions and a search miss is inconclusive", () => {
  const cp = courseScope("cp");
  const prompt = applyCourseInstructions(PRESCRIBED_CASE_LIST_HEADING, cp) ?? "";
  assert.match(prompt, /explicitly confirms it is excluded/);
  assert.match(prompt, /could not verify/);
  assert.match(prompt, /Do not describe unverified or excluded cases from memory/);
  assert.equal(applyCourseInstructions(prompt, cp), prompt);
  const renamed = applyCourseInstructions(prompt, { ...cp, label: "New course" });
  assert.ok(renamed?.includes("prescribed New course case list"));
});
