"use client";

import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, GraduationCap } from "lucide-react";
import { useEffect, useRef } from "react";
import { type CourseScope, type CourseCode } from "@/lib/course";

type Props = { courses: CourseScope[]; onSelect: (course: CourseCode) => void };

export function CourseDialog({ courses, onSelect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="course-title"
      onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-background text-foreground"
    >
      <div className="mx-auto flex min-h-full max-w-lg flex-col justify-center gap-3 p-6">
        <h1 id="course-title" className="text-2xl font-semibold">
          Choose your course
        </h1>
        <p className="mb-3 text-sm text-muted-foreground">
          You can switch courses in the message box. Each course has its own
          chat history.
        </p>
        {courses.map(({ code, label, restrictCases }) => (
          <button
            key={code}
            type="button"
            onClick={() => onSelect(code)}
            className="rounded-xl border p-5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="font-medium">
              {label} ({code.toUpperCase()})
            </span>
            <span className="mt-1 block text-sm text-muted-foreground">
              {restrictCases
                ? "Search only cases on the prescribed list."
                : "Search the full case database."}
            </span>
          </button>
        ))}
      </div>
    </dialog>
  );
}

export function CourseSelect({
  courses,
  course,
  onSelect,
  disabled,
}: Props & { course: CourseCode; disabled: boolean }) {
  const current = courses.find(({ code }) => code === course);
  return (
    <Select.Root value={course} onValueChange={onSelect} disabled={disabled}>
      <Select.Trigger
        aria-label={`Course: ${current?.label ?? course}`}
        className="group inline-flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-foreground/75 transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-foreground/5 data-[state=open]:text-foreground disabled:cursor-default disabled:opacity-50"
      >
        <GraduationCap className="size-[17px] shrink-0" aria-hidden />
        <span className="truncate">{current?.label ?? course}</span>
        <Select.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <Select.Viewport className="max-h-[min(22rem,var(--radix-select-content-available-height))] p-1.5">
            <Select.Group>
              <Select.Label className="px-3 py-2 text-xs font-medium text-muted-foreground">
                Switch course
              </Select.Label>
              {courses.map(({ code, label, restrictCases }) => (
                <Select.Item
                  key={code}
                  value={code}
                  textValue={label}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 outline-none select-none data-[state=checked]:bg-muted/70 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium wrap-anywhere">
                      <Select.ItemText>{label}</Select.ItemText>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground wrap-anywhere">
                      {code.toUpperCase()} ·{" "}
                      {restrictCases ? "Prescribed cases" : "Full database"}
                    </span>
                  </span>
                  <Select.ItemIndicator>
                    <Check className="size-4" aria-hidden />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Group>
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
