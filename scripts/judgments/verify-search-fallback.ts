import assert from 'node:assert/strict';
import pg from 'pg';
import { searchJudgmentChunks } from '@/lib/pg-search';
import { withTimeout } from '@/lib/tools/shared';
import { prisma } from '@/lib/prisma';
async function main() {
 const url = new URL(process.env.DATABASE_URL ?? '');
 assert(['localhost','127.0.0.1'].includes(url.hostname) && url.pathname.startsWith('/clic_judgment_test_'));
 process.env.AZURE_OPENAI_KEY = 'fixture-key';
 process.env.AZURE_OPENAI_ENDPOINT = 'https://embedding.invalid/v1';
 process.env.RERANK_ENABLED = 'false';
 const { searchJudgmentsTool, judgmentToolOutputSchema } = await import('@/lib/tools/search-judgments');
 const execute = searchJudgmentsTool.execute;
 assert(execute);
 const search = async () => judgmentToolOutputSchema.parse(await execute(
  {query:'landlord',languageCode:'en'},
  {toolCallId:'fallback-regression',messages:[],context:{}},
 ));
 const client = new pg.Client({connectionString:url.href});
 await client.connect();
 const previousFetch = globalThis.fetch;
 const embedding = [1,...Array(3071).fill(0)];
 let embeddingsAvailable = false;
 globalThis.fetch = async (input) => {
  assert.equal(String(input), 'https://embedding.invalid/v1/embeddings');
  if (embeddingsAvailable) return Response.json({data:[{embedding}],usage:{prompt_tokens:1}});
  return Response.json({error:{message:'Fixture embedding failure'}},{status:400});
 };
 let renamed = false;
 try {
  process.env.JUDGMENT_FULLTEXT_ENABLED='true';
  await client.query('BEGIN');
  try {
   await client.query('LOCK TABLE judgment_fulltext_chunks IN ACCESS EXCLUSIVE MODE');
   const [hits, fallback] = await Promise.all([
    withTimeout(searchJudgmentChunks('landlord',{embedding,languageCodes:['en']}),12_000,
     'summary fallback while full-text is locked'),
    search(),
   ]);
   assert(hits.some(hit=>hit.judgmentId===1 && !hit.documentId && hit.content.includes('Legacy landlord')));
   assert('results' in fallback && fallback.partial && fallback.results.some(hit=>hit.judgmentId===1));
  } finally {
   await client.query('ROLLBACK');
  }
  await client.query('ALTER TABLE judgment_fulltext_chunks RENAME TO review_unavailable_chunks');
  renamed=true;
  const hits = await searchJudgmentChunks('landlord',{embedding,languageCodes:['en']});
  assert(hits.some(hit=>hit.judgmentId===1 && !hit.documentId && hit.content.includes('Legacy landlord')));
  embeddingsAvailable = true;
  const result = await search();
  assert('results' in result && result.partial && result.results.some(hit=>hit.judgmentId===1 && !hit.documentId));
  console.log(JSON.stringify({passed:true,fulltextLockTimeout:true,fulltextUnavailable:true,summaryPreserved:true,partialReported:true,providerCalls:0}));
 } finally {
  globalThis.fetch = previousFetch;
  if(renamed) await client.query('ALTER TABLE review_unavailable_chunks RENAME TO judgment_fulltext_chunks');
  await client.end();await prisma.$disconnect();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
