import type { CourseScope } from "./course";

type Question = { title: string; label: string; action: string };

export function courseQuestions(course: CourseScope): Question[] {
  switch (course.code) {
    case "cle":
      return [
        {
          title: "Interviewing a client",
          label: "What questions should I ask in a tenancy dispute?",
          action: "I’m a Hong Kong law clinic student interviewing a tenant whose landlord kept the deposit for repairs. Help me plan the interview. Start with open questions, then suggest follow-ups about the timeline, evidence and the client’s goals. Focus on gathering facts without giving legal advice.",
        },
        {
          title: "Preparing a case summary",
          label: "How do I identify the key facts and legal issues?",
          action: "A client says their employer owes them final wages but the employer disputes the hours worked. Help me prepare a case summary for my supervising lawyer in Hong Kong. Separate reported facts, disputed points, missing evidence and legal issues to research. Do not invent facts.",
        },
      ];
    case "cp":
      return [
        {
          title: "Default or summary judgment?",
          label: "When can a claim be resolved without trial?",
          action: "In Hong Kong civil procedure, compare default and summary judgment. How would the claimant’s options differ if no defence was filed or a defence appears to have no merit? Explain the procedural requirements using the applicable rules. Cite only relevant prescribed cases and say if none can be verified.",
        },
        {
          title: "Discovery of documents",
          label: "Which documents must a party disclose?",
          action: "In Hong Kong civil proceedings, a party has emails that undermine its claim and confidential correspondence with its lawyer. Explain how to assess relevance, discovery and privilege under the applicable rules. Distinguish listing documents from allowing inspection. Cite only relevant prescribed cases and say if none can be verified.",
        },
      ];
    default: {
      const sources = course.restrictCases ? "the prescribed cases" : "Hong Kong case law";
      return [
        {
          title: "Compare two cases",
          label: course.label,
          action: `Using ${sources}, compare two cases relevant to ${course.label}. Which facts mattered most to each court’s reasoning?`,
        },
        {
          title: "Practise an exam question",
          label: course.label,
          action: `Give me a short Hong Kong problem question for ${course.label} based on ${sources}. Let me identify the issues before showing me a model answer.`,
        },
      ];
    }
  }
}
