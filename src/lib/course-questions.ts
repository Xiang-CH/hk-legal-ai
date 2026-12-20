import type { CourseScope } from "./course";

type Question = { title: string; label: string; action: string };

export function courseQuestions(course: CourseScope): Question[] {
  switch (course.code) {
    case "cle":
      return [
        {
          title: "My landlord kept my deposit",
          label: "How can I get it back?",
          action: "I moved out of my flat in Hong Kong and my landlord kept my deposit for repairs. What evidence should I collect, and how can I challenge the deductions?",
        },
        {
          title: "My employer owes me wages",
          label: "Where can I get help?",
          action: "My employer in Hong Kong has not paid my final wages. What records should I keep, and where can I bring a claim?",
        },
      ];
    case "cp":
      return [
        {
          title: "Default or summary judgment?",
          label: "Compare two ways to resolve a claim before trial.",
          action: "In Hong Kong civil procedure, how does the claimant’s next step differ if the defendant files no defence or files a defence that appears to have no merit? Compare default and summary judgment using the prescribed cases.",
        },
        {
          title: "Setting aside a default judgment",
          label: "What if the writ went to an old address?",
          action: "A defendant learns of a default judgment after the writ was sent to an old address. How should the court assess service and the application to set aside the judgment? Use the prescribed cases to explain the distinction between regular and irregular judgments.",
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
