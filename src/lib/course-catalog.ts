import { prisma } from "./prisma";

export async function loadCitationCatalog() {
  const [judgments, parallelCitations, aliases] = await Promise.all([
    prisma.judgment.findMany({
      select: {
        id: true,
        neutralCitation: true,
        courtName: true,
        year: true,
        number: true,
      },
    }),
    prisma.parallelCitations.findMany({
      select: { judgmentId: true, citation: true },
    }),
    prisma.judgmentCitationAlias.findMany({
      select: { judgmentId: true, original: true, normalized: true },
    }),
  ]);
  return { judgments, parallelCitations, aliases };
}
