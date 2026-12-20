"use client";
import { createContext, useContext, useSyncExternalStore, useEffect, type ReactNode } from "react";

interface DevModeContextType {
  isDevMode: boolean;
}

const DevModeContext = createContext<DevModeContextType | undefined>(undefined);

const STORAGE_KEY = "devMode";
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach(l => l());
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  window.addEventListener("storage", callback);
  return () => {
    listeners.delete(callback);
    window.removeEventListener("storage", callback);
  };
}

function getSnapshot(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    // A blocked preference store must not prevent the chat from mounting.
    return false;
  }
}

function getServerSnapshot(): boolean {
  return false;
}

function setDevMode(enabled: boolean) {
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch {
    console.warn("Dev mode could not be changed because local storage is unavailable.");
    return;
  }
  notifyListeners();
  console.info(enabled ? "Dev mode enabled." : "Dev mode disabled.");
}

export function DevModeProvider({ children }: { children: ReactNode }) {
  const isDevMode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    const previous = Object.getOwnPropertyDescriptor(window, "devMode");
    const commands = { on: () => setDevMode(true), off: () => setDevMode(false) };
    Object.defineProperty(window, "devMode", { configurable: true, value: commands });
    return () => {
      if (Reflect.get(window, "devMode") !== commands) return;
      if (previous) Object.defineProperty(window, "devMode", previous);
      else Reflect.deleteProperty(window, "devMode");
    };
  }, []);

  return (
    <DevModeContext.Provider value={{ isDevMode }}>
      {children}
    </DevModeContext.Provider>
  );
}

export function useDevMode() {
  const context = useContext(DevModeContext);
  if (context === undefined) {
    throw new Error("useDevMode must be used within a DevModeProvider");
  }
  return context;
}
