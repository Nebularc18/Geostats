import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { API_URL, currentAccount, subscribeAccount } from "./api";
export function usePreference<T>(name: string, initial: T) {
  const account = useSyncExternalStore(subscribeAccount, currentAccount, () => null);
  const key = account ? "geostats:" + API_URL + ":" + account + ":" + name : "";
  const fallback = useRef(initial);
  const [state, set] = useState({ key: "", value: initial });
  useEffect(() => {
    let value = fallback.current;
    try {
      const raw = key && localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) value = parsed as T;
      }
    } catch {
      /* Storage may be disabled. */
    }
    set({ key, value });
  }, [key]);
  function save(value: T) {
    if (!key || currentAccount() !== account) return;
    set({ key, value });
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Retain the change in memory. */
    }
  }
  return [key === state.key ? state.value : fallback.current, save, !!key && state.key === key] as const;
}
