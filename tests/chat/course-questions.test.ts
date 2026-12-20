import assert from "node:assert/strict";
import { test } from "node:test";
import { courseScope } from "../../src/lib/course";
import { courseQuestions } from "../../src/lib/course-questions";

test("starter questions follow the selected course and its case scope", () => {
  const cle = courseQuestions(courseScope("cle"));
  assert.match(cle[0].action, /interview.*deposit/);
  assert.match(cle[1].action, /wages.*case summary/);
  const cp = courseQuestions(courseScope("cp"));
  assert.match(cp[0].action, /summary judgment/);
  assert.match(cp[1].action, /discovery and privilege/);
  assert.ok(cp.every(q => q.action.includes("prescribed cases")));

  for (const restrictCases of [true, false]) {
    const questions = courseQuestions({ code: "new", label: "Contract Law", restrictCases });
    assert.equal(questions.length, 2);
    for (const question of questions) {
      assert.ok(question.action.includes("Contract Law"));
      assert.equal(question.action.includes("prescribed cases"), restrictCases);
    }
  }
});
