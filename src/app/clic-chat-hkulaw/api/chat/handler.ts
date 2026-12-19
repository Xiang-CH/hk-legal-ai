import { enabledCourse } from "@/lib/course-store";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { after } from "next/server";
import { randomUUID } from "node:crypto";
import { createJudgmentSearchDebug, createSearchRequestTerminal, searchErrorDetails } from "@/lib/judgment-search-debug";
import { retrieveSearchQueries } from "@/lib/search-fanout";
import { SYSTEM_PROMPT_MAX_CHARS } from "@/lib/chat-settings";
import {
	clientIpFromHeaders,
	domainFromHeaders,
	recordChatUsage,
	usageLoggingEnabled,
	type ChatUsageLogInput,
} from "@/lib/usage-log";

import type { LegislationSection, MyUIMessage, JudgmentSummary } from "@/lib/types";
import { chatDataSchemas, metadataSchema } from "@/lib/types";
import { createLegacyChatAgent, DEFAULT_AGENT_MAX_STEPS, AGENT_MAX_STEPS_CAP } from "@/lib/chat-agent";
import { applyCourseInstructions, caseCourseCode, type CourseScope } from "@/lib/course";
import { createAgenticChatResponse, type TraceCompletion } from "@/lib/agent-stream";
import { searchTools } from "@/lib/tools";
import { rewriteQuery, getEmbeddings, convertClicResultsToXml, convertLegislationResultsToXml, convertJudgmentResultsToXml } from "./helper";
import { sourcePrompt } from "@/lib/prompts";
import {
	createUIMessageStream,
	createUIMessageStreamResponse,
	convertToModelMessages,
	safeValidateUIMessages,
	toUIMessageStream,
} from "ai";
import { searchClic, searchJudgmentSummary, RERANK_TOP_CLIC, RERANK_TOP_JUDGMENT } from "./helper";
import { applyRerank, createRerankUsage } from "@/lib/rerank";
import { calculateGpt6LunaCost } from "@/lib/pricing";
import { type ClicPage } from "@/lib/types";
import {
	propagateAttributes,
	startActiveObservation,
} from "@langfuse/tracing";
import { langfuseSpanProcessor } from "@/instrumentation";

// Never statically prerender: handlers need runtime env (DATABASE_URL, API keys).


/* T10: single-pg backend — pg fusion (helper.ts) + app-side Cohere rerank. */

/* T09: candidates per corpus entering the single global rerank call (cost + 429 bound). */
const RERANK_CANDIDATE_CAP = 30;

const correlationIdSchema = z.string().trim().min(1).max(200);

const chatRequestSchema = z.object({
	messages: z.array(z.unknown()),
	maxSteps: z.number().int().min(1).optional(),
	searchDepth: z.number().int().min(1).optional(),
	agenticSearchEnabled: z.boolean().optional(),
	// Dev panel override for the system prompt; absent => built-in searchPrompt.
	systemPrompt: z.string().trim().min(1).max(SYSTEM_PROMPT_MAX_CHARS).optional(),
	debugJudgmentSearch: z.boolean().optional(),
	sessionId: correlationIdSchema.optional(),
	userId: correlationIdSchema.optional(),
});

type ChatRequest = z.infer<typeof chatRequestSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** Flatten a model message's content to plain text (for usage logging). */
function contentToText(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.map((part) =>
				isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : "",
			)
			.join(" ")
			.trim();
	}
	return "";
}

function normalizeMessageMetadata(messages: unknown[]): unknown[] {
	return messages.map((message) => {
		if (!isRecord(message) || "metadata" in message) return message;
		return { ...message, metadata: {} };
	});
}

function configuredMaxSteps(): number {
	const configured = Number(process.env.AGENTIC_MAX_STEPS ?? DEFAULT_AGENT_MAX_STEPS);
	return Number.isFinite(configured)
		? Math.min(AGENT_MAX_STEPS_CAP, Math.max(1, Math.floor(configured)))
		: DEFAULT_AGENT_MAX_STEPS;
}

function resolveMaxSteps(requested: number | undefined): number {
	const value = requested ?? configuredMaxSteps();
	return Math.min(AGENT_MAX_STEPS_CAP, Math.max(1, value));
}

/**
 * Note: Prisma middlewares ($use) are not available in the current client types.
 * We handle timeouts per-query instead of using prisma.$use middleware.
 */

async function collectSearchHits<T>(items: AsyncIterable<T>): Promise<T[]> {
	const hits: T[] = [];
	for await (const item of items) hits.push(item);
	return hits;
}

async function handleLegacyChat(
	messages: MyUIMessage[],
	searchDepth: number,
	onTraceComplete: TraceCompletion,
	instructions: string | undefined,
	debugJudgmentSearch: boolean | undefined,
	abortSignal: AbortSignal | undefined,
	scope: CourseScope,
) {
	// Build the model input and the retrieval query from the latest user message.
	const modelMessages = await convertToModelMessages(messages);
	const inputText = modelMessages[modelMessages.length - 1].content;
	// T09: the single global rerank per corpus scores against the ORIGINAL user
	// question, not the rewritten queries (which served retrieval breadth).
	const rerankQuery = typeof inputText === "string"
		? inputText
		: inputText.filter((part) => part.type === "text").map((part) => part.text).join(" ");

	let terminal: ReturnType<typeof createSearchRequestTerminal> | undefined;
	const reportError = (error: unknown) => {
		terminal?.("request_error", searchErrorDetails(error));
		onTraceComplete({ output: "", error });
		return "An error occurred.";
	};

	const stream = createUIMessageStream<MyUIMessage>({
		execute: async ({ writer }) => {
			const requestDebug = createJudgmentSearchDebug("legacy", debugJudgmentSearch ? (entry) => {
				writer.write({ type: "data-judgmentSearchDebug", data: entry, transient: true });
			} : undefined);
			requestDebug.log("request_start");
			terminal = createSearchRequestTerminal(requestDebug, abortSignal);
			abortSignal?.throwIfAborted();
			const searchQueries = await requestDebug.stage("query_rewrite", () => startActiveObservation("rewrite-query", async (span) => {
				span.update({ input: inputText });
				const queries = (await rewriteQuery(modelMessages)).slice(0, 3);
				span.update({ output: queries });
				return queries;
			}), (queries) => ({ queryCount: queries.length }));

			// 1. Send initial status (transient - won't be added to message history)
			writer.write({
				type: "data-data",
				data: { type: "notification", message: "Processing your request...", level: "info" },
				transient: true, // This part won't be added to message history
			});

			// 2. Send message metadata
			writer.write({
				type: "message-metadata",
				messageMetadata: {
					searchQuery: searchQueries.join("\n"),
					searchQueries: searchQueries,
				},
			});

			const clicResults: ClicPage[] = [];
			// T09: merged fusion candidates (pre-rerank) — feeds legislation nid lookup
			// so graph recall isn't narrowed to the reranked top-10.
			const clicCandidates: ClicPage[] = [];
			// T09: request-scoped rerank accounting -> cost summary (onFinish).
			const rerankUsage = createRerankUsage();
			const legislationResults: LegislationSection[] = [];
			const judgmentResults: JudgmentSummary[] = [];

			// Semantic Search (CLIC + Judgment Summary)
			// Order: per-query fusion (lex+vec RRF top-30) -> cross-query merge/dedupe
			// (best rrf wins) -> SINGLE rerank per corpus vs the original question ->
			// global top-10 / top-8. Rerank must sit AFTER the merge: per-query rerank
			// scores aren't comparable across queries and the merge was arrival-ordered,
			// plus it fired up to 6 rerank calls/turn (the 429s). Now: 2 calls.
			await startActiveObservation("semantic-search", async (span) => {
				span.update({
					input: { queries: searchQueries },
				});

				const judgmentCourse = caseCourseCode(scope);
				const retrieval = await retrieveSearchQueries(searchQueries, requestDebug, {
					embed: getEmbeddings,
					clic: (query, embedding) => collectSearchHits(searchClic(query, { embedding })),
					judgments: (query, embedding, queryDebug, onPartial) =>
						collectSearchHits(searchJudgmentSummary(query, {
							embedding,
							onPartial,
							...(judgmentCourse ? { caseCourseCode: judgmentCourse } : {}),
						}, queryDebug)),
				});
				abortSignal?.throwIfAborted();
				if (searchQueries.length > 0 && retrieval.completed === 0) throw new Error("All search queries failed");
				for (const result of retrieval.clicLists.flat()) {
					const existing = clicCandidates.find((r) => r.nid === result.nid && r.chunk_no === result.chunk_no);
					if (!existing) clicCandidates.push(result);
					else if ((result.rrf_score ?? 0) > (existing.rrf_score ?? 0)) Object.assign(existing, result);
				}
				const judgmentCandidates: JudgmentSummary[] = [];
				for (const result of retrieval.judgmentLists.flat()) {
					const existing = judgmentCandidates.find((r) => r.judgmentId === result.judgmentId && r.documentId === result.documentId && r.chunk_no === result.chunk_no);
					if (!existing) judgmentCandidates.push(result);
					else if ((result.rrf_score ?? 0) > (existing.rrf_score ?? 0)) Object.assign(existing, result);
				}
				if (retrieval.partial) requestDebug.log("retrieval_partial");

				// Global RRF order, cap rerank input, then ONE rerank per corpus.
				const topByRrf = <T extends { rrf_score?: number | null }>(rows: T[]) =>
					[...rows].sort((a, b) => (b.rrf_score ?? 0) - (a.rrf_score ?? 0)).slice(0, RERANK_CANDIDATE_CAP);

				const [rerankedClic, rerankedJudgment] = await Promise.all([
					startActiveObservation("rerank-clic", async (rspan) => {
						const out = await applyRerank(rerankQuery, topByRrf(clicCandidates), {
							getText: (h) => h.content,
							topN: RERANK_TOP_CLIC,
							onFallback: (details) => requestDebug.log("rerank_fallback", { ...details, corpus: "clic" }),
							usage: rerankUsage,
						});
						rspan.update({ input: rerankQuery, output: { candidates: Math.min(clicCandidates.length, RERANK_CANDIDATE_CAP), final: out.length } });
						return out;
					}),
					requestDebug.stage("rerank", () => startActiveObservation("rerank-judgment", async (rspan) => {
						const out = await applyRerank(rerankQuery, topByRrf(judgmentCandidates), {
							getText: (h) => h.summary,
							topN: RERANK_TOP_JUDGMENT,
							onFallback: (details) => requestDebug.log("rerank_fallback", { ...details, corpus: "judgment" }),
							usage: rerankUsage,
						});
						rspan.update({ input: rerankQuery, output: { candidates: Math.min(judgmentCandidates.length, RERANK_CANDIDATE_CAP), final: out.length } });
						return out;
					}), (rows) => ({ hitCount: rows.length, scoredCount: rows.filter((row) => row.rerank_score != null).length })),
				]);

				// 3. Send message sources (deterministic order: clic, then judgment)
				for (const { item: result, rerank_score } of rerankedClic) {
					clicResults.push({ ...result, rerankerScore: rerank_score ?? undefined, rerank_score });
					writer.write({
						type: "source-url",
						sourceId: `clic-${result.nid}-${result.chunk_no}`,
						url: result.url,
						title: result.title,
						providerMetadata: {
							custom: {
								rrf_score: result.rrf_score ?? result.score ?? null,
								rerank_score: rerank_score ?? null,
								snippet: result.snippet ?? result.caption ?? "",
							},
						},
					});
				}
				for (const { item: result, rerank_score } of rerankedJudgment) {
					judgmentResults.push({ ...result, rerankerScore: rerank_score ?? undefined, rerank_score });
					writer.write({
						type: "source-url",
						sourceId: `judgment-${result.judgmentId}-${result.documentId ? `${result.documentId}-` : ""}${result.chunk_no}`,
						url: process.env.HKLII_BASEURL + result.url,
						title: result.neutralCitation,
						providerMetadata: {
							custom: {
								rrf_score: result.rrf_score ?? result.score ?? null,
								rerank_score: rerank_score ?? null,
								snippet: result.snippet ?? result.caption ?? "",
							},
						},
					});
				}

				span.update({
					output: {
						clicCandidates: clicCandidates.length,
						clicResultsCount: clicResults.length,
						judgmentCandidates: judgmentCandidates.length,
						judgmentResultsCount: judgmentResults.length,
					},
				});
			});
			requestDebug.log("retrieval_end", { hitCount: judgmentResults.length });
			let uniqueLegislationResults: LegislationSection[] = [];
			// SQL Search - with error handling
			if (searchDepth > 1) {
				const clicNidsToSearch = [...new Set(clicCandidates.map((r) => r.nid))];
				// console.log("Clic NIDs to search: ", clicNidsToSearch);

				if (clicNidsToSearch.length > 0) {
					await startActiveObservation("search-legislation-sql", async (sqlSpan) => {
						sqlSpan.update({
							input: { clicNids: clicNidsToSearch, searchDepth },
						});

						try {
							const startTime = Date.now();
						// Per-query timeout (10s) instead of global middleware
						const queryPromise = prisma.clicPage.findMany({
							where: {
								nid: {
									in: clicNidsToSearch,
								},
							},
							include: {
								referencingLegislationSections: {
									select: {
										capNumber: true,
										sectionNumber: true,
										subsectionNumber: true,
										sectionHeading: true,
										content: true,
										url: true,
										parentLegislationCap: {
											select: {
												title: true,
											},
										},
										referencingLegislationSections: searchDepth > 2? {
											select: {
												capNumber: true,
												sectionNumber: true,
												subsectionNumber: true,
												sectionHeading: true,
												content: true,
												url: true,
												parentLegislationCap: {
													select: {
														title: true,
													},
												},
												referencingLegislationSections: searchDepth > 3? {
													select: {
														capNumber: true,
														sectionNumber: true,
														subsectionNumber: true,
														sectionHeading: true,
														content: true,
														url: true,
														parentLegislationCap: {
															select: {
																title: true,
															},
														},
													},
												}: false
											},
										} : false,
									},
								}
							}
						});

						const sqlSearchResults = await Promise.race([
							queryPromise,
							new Promise<never>((_, reject) =>
								setTimeout(() => reject(new Error('Database query timeout')), 10000)
							),
						]);

						// console.log("SQL Search Results: ", sqlSearchResults);


						const queryTime = Date.now() - startTime;
						// console.log(`SQL Result`, sqlSearchResults);
						writer.write({
							type: "data-data",
							data: { type: "notification", message: `SQL search completed in ${queryTime}ms.`, level: "info" },
							transient: true,
						});

						legislationResults.push(...sqlSearchResults.flatMap((result) => {
							return result.referencingLegislationSections.map((section) => ({
								capNumber: section.capNumber,
								sectionNumber: section.sectionNumber,
								subsectionNumber: section.subsectionNumber || undefined,
								capTitle: section.parentLegislationCap?.title || "",
								sectionHeading: section.sectionHeading || "",
								content: section.content,
								url: section.url,
							}));
						}));

						// console.log("Legislation Results length: ", legislationResults.length);

						sqlSpan.update({
							output: {
								resultsCount: legislationResults.length,
								queryTimeMs: queryTime,
							},
						});

						} catch (error) {
							console.error("Error fetching SQL search results:", error);
							sqlSpan.update({
								output: error,
								level: "ERROR",
							});
							// Send error notification but continue with stream
							writer.write({
								type: "data-data",
								data: { type: "notification", message: "Warning: Could not fetch related legislation", level: "warning" },
								transient: true,
							});
						}
					});
				}


				// Filter out duplicate legislation results
				uniqueLegislationResults = legislationResults.filter((legislation, index, self) => {
					const sourceId = `cap-${legislation.capNumber}-${legislation.sectionNumber}`;
					return index === self.findIndex((item) =>
						`cap-${item.capNumber}-${item.sectionNumber}` === sourceId
					);
				});
				// console.log("Unique Legislation Results: ", uniqueLegislationResults);


				// 4. Send Legislation results
				for (const legislation of uniqueLegislationResults) {
					writer.write({
						type: "source-url",
						sourceId: `cap-${legislation.capNumber}-${legislation.sectionNumber}`,
						url: legislation.url,
						title: `Cap ${legislation.capNumber}, ${legislation.sectionNumber}: ${legislation.capTitle}`,
						providerMetadata: {
							custom: {
								rrf_score: legislation.rrf_score ?? legislation.score ?? null,
								rerank_score: legislation.rerank_score ?? legislation.rerankerScore ?? null,
								snippet: legislation.snippet ?? legislation.sectionHeading,
							},
						},
					});
				}
			}

			// const systemPrompt = searchPrompt.replace("{{clicPages}}", convertClicResultsToXml(clicResults)).replace("{{legislationSections}}", convertLegislationResultsToXml(uniqueLegislationResults));
			// console.log("systemPrompt: ", systemPrompt);
			// console.log("Judgment Results: ", judgmentResults);

			// Final prompt to model
			modelMessages.push({
				role: "system",
				content: sourcePrompt
					.replace("{{clicPages}}", convertClicResultsToXml(clicResults))
					.replace("{{legislationSections}}", convertLegislationResultsToXml(uniqueLegislationResults))
					.replace("{{judgmentSummaries}}", convertJudgmentResultsToXml(judgmentResults)),
			});
			// console.log("modelMessages: ", modelMessages);

			abortSignal?.throwIfAborted();
			const result = await createLegacyChatAgent(instructions).stream({
				prompt: modelMessages,
				abortSignal,
				onEnd({ usage, text, reasoningText }) {
						const cost = calculateGpt6LunaCost(usage);
						// T09: rerank cost is per API call (Cohere bills searches, not docs).
						// Set RERANK_COST_PER_CALL from the Foundry portal pricing; default 0.
						const rerankCost = rerankUsage.calls * Number(process.env.RERANK_COST_PER_CALL || 0);
						onTraceComplete({
							output: text,
							usage: {
								inputTokens: usage.inputTokens,
								outputTokens: usage.outputTokens,
								totalTokens: usage.totalTokens,
								costUsd: cost.totalCost + rerankCost,
							},
							stepCount: 1,
							toolCallCount: 0,
						});
						const fullUsage = {
							inputTokens: cost.totalInputTokens,
							uncachedInputTokens: cost.uncachedInputTokens,
							cachedInputTokens: cost.cachedInputTokens,
							cacheWriteTokens: cost.cacheWriteTokens,
							outputTokens: cost.outputTokens,
							totalTokens: usage.totalTokens,
							reasoningTokens: cost.reasoningTokens,
							modelCost: {
								longContext: cost.longContext,
								uncachedInput: cost.uncachedInputCost,
								cachedInput: cost.cachedInputCost,
								cacheWrite: cost.cacheWriteCost,
								output: cost.outputCost,
								total: cost.totalCost,
							},
							foundryCost: cost.totalCost,
							rerankCalls: rerankUsage.calls,
							rerankDocuments: rerankUsage.documents,
							rerankCost,
						};
						console.log("Usage: ", fullUsage);
						console.log("Rerank usage: ", rerankUsage);
						console.log("Reasoning Text: ", reasoningText);

						writer.write({
							type: "message-metadata",
							messageMetadata: {
								searchMode: "legacy",
								maxSteps: 1,
								stepCount: 1,
								toolCallCount: 0,
								searchQuery: searchQueries.join("\n"),
								searchQueries: searchQueries,
								usage: fullUsage,
							},
						});

						// 5. Send completion notification (transient)
						writer.write({
							type: "data-data",
							data: { type: "notification", message: "Request completed", level: "info" },
							transient: true, // Won't be added to message history
						});
					},
				});

			const answer = toUIMessageStream<Record<never, never>, MyUIMessage>({
				stream: result.stream,
				sendReasoning: true,
				onError: reportError,
			});
			writer.merge(debugJudgmentSearch ? answer.pipeThrough(new TransformStream({
				transform(chunk, controller) {
					if (chunk.type === "finish") {
						terminal?.(chunk.finishReason === "error" ? "request_error" : "request_end", {
							finishReason: chunk.finishReason,
						});
					}
					if (chunk.type === "abort") terminal?.("request_aborted");
					controller.enqueue(chunk);
				},
				flush() {
					terminal?.("request_error", { reason: "missing_finish" });
				},
			})) : answer);
		},
		onError: reportError,
		onEnd: async () => {
			onTraceComplete({ output: "" });
			// Critical for serverless: flush traces after the response stream closes.
			await langfuseSpanProcessor.forceFlush();
		},
	});

	return createUIMessageStreamResponse({ stream });
}

export async function handleChatRequest(req: Request, scope: CourseScope): Promise<Response> {
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}

	const parsedRequest = chatRequestSchema.safeParse(body);
	if (!parsedRequest.success) {
		return Response.json({ error: "Invalid chat request", issues: parsedRequest.error.issues }, { status: 400 });
	}

	const request: ChatRequest = parsedRequest.data;
	const validated = await safeValidateUIMessages<MyUIMessage>({
		messages: normalizeMessageMetadata(request.messages),
		metadataSchema,
		dataSchemas: chatDataSchemas,
		tools: searchTools,
	});
	if (!validated.success) {
		return Response.json({ error: "Invalid chat messages", detail: validated.error.message }, { status: 400 });
	}

	const modelMessages = await convertToModelMessages(validated.data);
	const inputText = modelMessages[modelMessages.length - 1]?.content ?? "";
	const maxSteps = resolveMaxSteps(request.maxSteps);
	const searchDepth = request.searchDepth ?? 2;
	const serverAgenticEnabled = process.env.AGENTIC_SEARCH_ENABLED === "true";
	// Server flag is the upper bound (kill switch); the client may only opt out.
	const agenticSearchEnabled = serverAgenticEnabled && (request.agenticSearchEnabled ?? true);
	const searchMode = agenticSearchEnabled ? "agent" : "legacy";
	const instructions = applyCourseInstructions(request.systemPrompt, scope);
	const startedAt = Date.now();
	const questionText = contentToText(inputText);
	// Fall back to a per-request id so anonymous turns are still logged.
	const usageSessionId = request.sessionId ?? `anon-${randomUUID()}`;
	const requestMeta = {
		ip: clientIpFromHeaders(req.headers),
		userAgent: req.headers.get("user-agent"),
		domain: domainFromHeaders(req.headers),
	};

	return propagateAttributes(
		{
			traceName: "chat-message",
			userId: request.userId,
			sessionId: request.sessionId,
			tags: scope.restrictCases ? ["clic-chat", searchMode, `course:${scope.code}`] : ["clic-chat", searchMode],
			metadata: {
				searchMode,
				maxSteps: String(maxSteps),
				searchDepth: String(searchDepth),
				...(scope.restrictCases ? { course: scope.code } : {}),
			},
		},
		async () =>
			startActiveObservation(
				"chat-message",
				async (rootObservation) => {
					rootObservation.update({ input: inputText });
					let completed = false;
					const completeTrace: TraceCompletion = ({ output, error, usage, stepCount, toolCallCount }) => {
						if (completed) return;
						completed = true;
						if (error === undefined) {
							rootObservation.update({ output });
						} else {
							rootObservation.update({
								output,
								level: "ERROR",
								statusMessage: error instanceof Error ? error.message : String(error),
							});
						}
						rootObservation.end();

						// Anonymous usage log: production only, one successful turn per row.
						if (usageLoggingEnabled() && error === undefined && questionText) {
							const payload: ChatUsageLogInput = {
								sessionId: usageSessionId,
								question: questionText,
								answer: output,
								searchMode,
								model: process.env.LLM_MODEL || "gpt-5.4-mini",
								stepCount: stepCount ?? 1,
								toolCallCount: toolCallCount ?? 0,
								inputTokens: usage?.inputTokens ?? null,
								outputTokens: usage?.outputTokens ?? null,
								totalTokens: usage?.totalTokens ?? null,
								costUsd: usage?.costUsd ?? null,
								latencyMs: Date.now() - startedAt,
								...requestMeta,
							};
							try {
								after(() => recordChatUsage(payload));
							} catch (logError) {
								console.error("Failed to schedule chat usage log", logError);
								void recordChatUsage(payload);
							}
						}
					};

					try {
						if (searchMode === "agent") {
							return await createAgenticChatResponse({
								instructions,
								debugJudgmentSearch: request.debugJudgmentSearch,
								messages: validated.data,
								maxSteps,
								abortSignal: req.signal,
								onTraceComplete: completeTrace,
								scope,
							});
						}

						return await handleLegacyChat(validated.data, searchDepth, completeTrace, instructions, request.debugJudgmentSearch, req.signal, scope);
					} catch (error) {
						completeTrace({ output: "", error });
						await langfuseSpanProcessor.forceFlush();
						throw error;
					}
				},
				{ asType: "agent", endOnExit: false },
			),
	);
}

export async function chatForCourse(req: Request, code: string) {
  const scope = await enabledCourse(code);
  if (!scope) return Response.json({ error: "Course unavailable. Reload to select another course." }, { status: 404 });
  return handleChatRequest(req, scope);
}
