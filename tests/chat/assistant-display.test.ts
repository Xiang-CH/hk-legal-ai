import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PreviewMessage } from "../../src/components/message";
import { DevModeProvider } from "../../src/hooks/use-dev-mode";
import type { MyUIMessage } from "../../src/lib/types";

const callArguments = JSON.stringify({
  query: "search-only-marker",
  topic: "copyright",
  languageCode: "en",
});

function renderMessage(parts: MyUIMessage["parts"], role: MyUIMessage["role"] = "assistant") {
  return renderToStaticMarkup(createElement(DevModeProvider, null,
    createElement(PreviewMessage, { message: { id: "message", role, parts } }),
  ));
}

test("assistant text preserves standalone and partial JSON as it streams", () => {
  const html = renderMessage([
    { type: "text", text: callArguments },
    { type: "text", text: `${callArguments}\n\nAnswer based on the sources.` },
    { type: "text", text: '{"que', state: "streaming" },
  ]);
  assert.match(html, /Answer based on the sources/);
  assert.match(html, /search-only-marker/);
  assert.match(html, /&quot;que/);
});

test("fenced JSON examples and user input remain visible", () => {
  const fenced = ["```json", callArguments, "```"].join("\n");
  assert.match(renderMessage([{ type: "text", text: fenced }]), /search-only-marker/);
  assert.match(renderMessage([{ type: "text", text: callArguments }], "user"), /search-only-marker/);
});

test("adjacent reasoning stays collapsed as one card between streamed parts", () => {
  type ReasoningPart = Extract<MyUIMessage["parts"][number], { type: "reasoning" }>;
  const firstPart: ReasoningPart = { type: "reasoning", text: "First reasoning paragraph", state: "streaming" };
  const firstDone: ReasoningPart = { ...firstPart, state: "done" };
  const nextPart: ReasoningPart = { type: "reasoning", text: "Second reasoning paragraph", state: "streaming" };
  const updates = [
    { parts: [firstPart], label: "Thinking" },
    { parts: [firstDone], label: "Reasoning" },
    { parts: [firstDone, { type: "step-start" }, { ...nextPart, text: "" }], label: "Thinking" },
    { parts: [firstDone, nextPart], label: "Thinking" },
    { parts: [firstDone, { ...nextPart, state: "done" }], label: "Reasoning" },
  ] satisfies { parts: MyUIMessage["parts"]; label: string }[];

  for (const { parts, label } of updates) {
    const html = renderMessage(parts);
    assert.equal(html.match(/data-slot="collapsible-trigger"/g)?.length, 1);
    assert.match(html, /aria-expanded="false"/);
    assert.doesNotMatch(html, /reasoning paragraph/);
    assert.ok(html.includes(`>${label}<`));
  }
});

test("failed tool output uses a failure icon and is excluded from completed count", () => {
  const html = renderMessage(Array.from({ length: 5 }, (_, i) => ({
    type: "tool-search_legislation" as const,
    state: "output-available" as const,
    toolCallId: `call-${i}`,
    input: { keywords: "copyright" },
    output: { error: "fixture rejected" },
  })));
  assert.match(html, /0\/5 completed · 5 failed/);
  assert.match(html, /lucide-x/);
  assert.doesNotMatch(html, /lucide-check/);
});

test("broad search renders partial, failed, and successful empty searches differently", () => {
  const input = { queries: ["copyright"] };
  const html = renderMessage([
    { type: "tool-full_search", state: "output-available", toolCallId: "partial", input,
      output: { searchQueries: input.queries, results: [], partial: true } },
    { type: "tool-full_search", state: "output-available", toolCallId: "failed", input,
      output: { error: "all search queries failed" } },
    { type: "tool-full_search", state: "output-available", toolCallId: "empty", input,
      output: { searchQueries: input.queries, results: [] } },
  ]);
  assert.match(html, /1\/3 completed · 1 partial · 1 failed/);
  assert.match(html, /Search incomplete · 0 results/);
  assert.match(html, /Search failed/);
  assert.match(html, /Completed · 0 results/);
});

test("direct judgment search shows available hits as partial when one source failed", () => {
  const html = renderMessage([{
    type: "tool-search_judgments",
    state: "output-available",
    toolCallId: "partial-judgments",
    input: { query: "landlord" },
    output: {
      partial: true,
      results: [{
        judgmentId: 1, chunk_no: 0, neutralCitation: null, courtName: null, year: null,
        caseAct: null, caseTitle: null, parties: null, snippet: "Summary fixture",
        url: null, rrf_score: 0, rerank_score: null,
      }],
    },
  }]);
  assert.match(html, /Partial results · 1/);
  assert.match(html, /0\/1 completed · 1 partial/);
  assert.doesNotMatch(html, /lucide-check/);
});
