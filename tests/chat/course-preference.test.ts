import assert from "node:assert/strict";
import { test } from "node:test";
import {
  saveActiveId,
  saveConversationList,
} from "../../src/lib/conversations";
import {
  loadCourse,
  resumeSession,
  saveCourse,
  sessionForSwitch,
  sessionCourse,
} from "../../src/lib/course-preference";

function withStorage(run: (values: Map<string, string>) => void) {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage },
  });
  try {
    run(values);
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("only a valid saved course skips the picker, and the last choice wins", () => {
  withStorage((values) => {
    assert.equal(loadCourse(), null);
    saveCourse("cp");
    assert.equal(loadCourse(), "cp");
    saveCourse("cle");
    assert.equal(loadCourse(), "cle");
    values.set("clic-chat:course", "unknown");
    assert.equal(loadCourse(), null);
  });
});

test("session links keep their course and switching resumes the active chat without creating entries", () => {
  withStorage((values) => {
    const chat = (id: string, updatedAt: number) => ({
      id,
      title: id,
      createdAt: 1,
      updatedAt,
    });
    saveCourse("cle");
    saveConversationList([chat("a", 1)], "cle");
    assert.equal(resumeSession("cp"), null);
    saveConversationList([chat("b", 2), chat("c", 3)], "cp");
    saveActiveId("b", "cp");
    const before = new Map(values);
    assert.equal(sessionCourse("b"), "cp");
    assert.equal(sessionCourse("a"), "cle");
    assert.equal(sessionCourse("deleted"), null);
    assert.equal(sessionCourse(null), null);
    assert.equal(resumeSession("cp"), "b");
    assert.equal(resumeSession("cle"), "a");
    assert.deepEqual(values, before);
    saveActiveId("deleted", "cp");
    assert.equal(resumeSession("cp"), "c");
  });
});

test("blocked storage prompts for a course and reports unsuccessful saves", () => {
  withStorage(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("Storage blocked");
      },
    });
    assert.equal(loadCourse(), null);
    assert.throws(() => saveCourse("cp"), /Storage blocked/);
    assert.equal(sessionCourse("unknown"), null);
    assert.equal(resumeSession("cle"), null);
  });
});

test("dynamic courses restore only while enabled", () => {
  withStorage(() => {
    const courses = [
      { code: "crim", label: "Criminal Procedure", restrictCases: true },
    ];
    saveCourse("crim");
    saveConversationList(
      [{ id: "session", title: "draft", createdAt: 1, updatedAt: 2 }],
      "crim",
    );
    assert.equal(loadCourse(courses), "crim");
    assert.equal(sessionCourse("session", courses), "crim");
    assert.equal(loadCourse([]), null);
    assert.equal(sessionCourse("session", []), null);
  });
});

test("switching into a new course creates exactly one session owned by the destination before navigation", () => {
  withStorage(() => {
    const source = sessionForSwitch("cle");
    const destination = sessionForSwitch("cp");
    assert.equal(sessionCourse(destination), "cp");
    assert.equal(sessionForSwitch("cp"), destination);
    assert.equal(sessionForSwitch("cle"), source);
    assert.notEqual(source, destination);
  });
});

test("a failed storage write never publishes a new session ID", () => {
  withStorage(() => {
    window.localStorage.setItem = () => { throw new Error("quota exceeded"); };
    assert.equal(sessionForSwitch("cp"), null);
    assert.equal(resumeSession("cp"), null);
  });
});
