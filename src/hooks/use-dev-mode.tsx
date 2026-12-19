"use client";
import { createContext, useContext, useSyncExternalStore, useCallback, ReactNode } from "react";

interface DevModeContextType {
  isDevMode: boolean;
  toggleDevMode: () => void;
  isLoaded: boolean;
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

export function DevModeProvider({ children }: { children: ReactNode }) {
  const isDevMode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  // getServerSnapshot returns false (hide on SSR), getSnapshot returns true (show on client)
  const isLoaded = useSyncExternalStore(subscribe, () => true, () => false);

  const toggleDevMode = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(!isDevMode));
    } catch {
      return;
    }
    notifyListeners();
  }, [isDevMode]);

  return (
    <DevModeContext.Provider value={{ isDevMode, toggleDevMode, isLoaded }}>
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
