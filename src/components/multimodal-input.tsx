"use client";

import { motion } from "framer-motion";
import type React from "react";
import {
  useRef,
  useEffect,
  useCallback,
  type Dispatch,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import { useLocalStorage, useWindowSize } from "usehooks-ts";

import { cn } from "@/lib/utils";

import { ArrowUpIcon, StopIcon } from "./icons";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { MyUIMessage } from "@/lib/types";

import type { CourseScope } from "@/lib/course";
import { courseQuestions } from "@/lib/course-questions";

export function MultimodalInput({
  course,
  courseSelector,
  draftId,
  input,
  setInput,
  isLoading,
  stop,
  messages,
  setMessages,
  sendMessage,
  handleSubmit,
  className,
}: {
  course: CourseScope;
  courseSelector: React.ReactNode;
  draftId?: string;
  input: string;
  setInput: (value: string) => void;
  isLoading: boolean;
  stop: () => void;
  messages: Array<MyUIMessage>;
  setMessages: Dispatch<SetStateAction<Array<MyUIMessage>>>;
  sendMessage: (message: string) => void;
  handleSubmit: (
    event?: {
      preventDefault?: () => void;
    },
  ) => void;
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const suggestedActions = courseQuestions(course);
  const { width } = useWindowSize();

  // Reflow when the viewport or sidebar changes the available line width.
  useEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    let lastWidth = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === lastWidth) return;
      lastWidth = entry.contentRect.width;
      adjustHeight();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, []);

  function adjustHeight() {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }

  // Drafts are namespaced per conversation so switching chats restores each draft.
  const storageKey = draftId ? `clic-chat:draft:${draftId}` : "input";
  const [localStorageInput, setLocalStorageInput] = useLocalStorage(
    storageKey,
    "",
  );
  const activeDraftKey = useRef<string | null>(null);

  useEffect(() => {
    if (textareaRef.current) {
      const domValue = textareaRef.current.value;
      // Prefer DOM value over localStorage to handle hydration
      const finalValue = domValue || localStorageInput || "";
      setInput(finalValue);
      adjustHeight();
    }
    activeDraftKey.current = storageKey;
    // Only run once after hydration
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When the active conversation changes, load its draft. Read straight from
  // the browser store: the useLocalStorage state still holds the previous
  // key's value during this commit, so it would load a stale draft.
  useEffect(() => {
    if (activeDraftKey.current === storageKey) return;
    activeDraftKey.current = storageKey;
    let draft = "";
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) draft = (JSON.parse(raw) as string) || "";
    } catch {
      draft = "";
    }
    setInput(draft);
    adjustHeight();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    setLocalStorageInput(input);
  }, [input, setLocalStorageInput]);

  // Re-fit the textarea whenever the value changes programmatically too (e.g.
  // cleared on submit or when switching drafts), not just on keystrokes.
  useEffect(() => {
    adjustHeight();
  }, [input]);

  const handleInput = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(event.target.value);
    adjustHeight();
  };

  const submitForm = useCallback(() => {
    handleSubmit();
    setLocalStorageInput("");

    if (width && width > 768) {
      textareaRef.current?.focus();
    }
  }, [handleSubmit, setLocalStorageInput, width]);

  return (
    <div className="relative w-full flex flex-col gap-4">
      {messages.length === 0 && (
        <div className="grid sm:grid-cols-2 gap-2 w-full max-w-full relative">
          {suggestedActions.map((suggestedAction, index) => (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ delay: 0.05 * index }}
              key={`suggested-action-${suggestedAction.title}-${index}`}
              className="min-w-0"
            >
              <Button
                type="button"
                variant="ghost"
                onClick={() => sendMessage(suggestedAction.action)}
                className="text-left border rounded-xl px-4 py-3.5 text-sm flex-1 gap-0 md:gap-1 flex-col w-full h-full justify-start items-start whitespace-normal wrap-anywhere"
              >
                <span className="max-w-full font-medium">{suggestedAction.title}</span>
                <span className="max-w-full text-muted-foreground whitespace-normal">
                  {suggestedAction.label}
                </span>
              </Button>
            </motion.div>
          ))}
        </div>
      )}

      <div className="min-w-0 rounded-xl border border-input bg-muted shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
        <Textarea
          ref={textareaRef}
          placeholder="Send a message..."
          value={input}
          onChange={handleInput}
          className={cn(
            "min-h-10 max-h-[45dvh] resize-none overflow-y-auto rounded-none border-0 !text-base shadow-none focus-visible:ring-0 dark:bg-transparent",
            className,
          )}
          rows={3}
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();

              if (isLoading) {
                toast.error("Please wait for the model to finish its response!");
              } else {
                submitForm();
              }
            }
          }}
        />
        <div className="flex items-center justify-between gap-2 px-1.5 pb-1">
          {courseSelector}

          {isLoading ? (
            <Button
              className="size-8 shrink-0 rounded-full p-1.5 border dark:border-zinc-600"
              onClick={(event) => {
                event.preventDefault();
                stop();
                // setMessages((messages) => sanitizeUIMessages(messages));
                setMessages(messages);
              }}
            >
              <StopIcon size={14} />
            </Button>
          ) : (
            <Button
              className="size-8 shrink-0 rounded-full p-1.5 border dark:border-zinc-600"
              onClick={(event) => {
                event.preventDefault();
                submitForm();
              }}
              disabled={input.length === 0}
            >
              <ArrowUpIcon size={14} />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
