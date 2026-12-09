import { useEffect, useState } from "react";
import type { BookRecord } from "@dmsp/shared";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";

type RequestState<T> = { path: string; data?: T; error?: string; offline?: boolean };

export async function requestBook<T>(path: string, signal?: AbortSignal): Promise<{ data: T; offline?: boolean }> {
  const local = path.endsWith("/availability");
  if (!local && navigator.onLine) {
    try {
      const data = await api<T>(path, { signal });
      if (path.includes("/record?") && !signal?.aborted) {
        void import("./book-cache.js").then(({ rememberBookRecord }) => rememberBookRecord(data as BookRecord));
      }
      return { data };
    } catch (error) {
      if (signal?.aborted || (error instanceof ApiRequestError && (error.status < 500 || error.code === "book_data_missing"))) {
        throw error;
      }
    }
  }
  signal?.throwIfAborted();
  const { cachedBookRequest, rememberBookRecord } = await import("./book-cache.js");
  const data = await cachedBookRequest(path) as T | undefined;
  if (data === undefined) throw new ApiRequestError(404, "offline_missing", "");
  if (path.includes("/record?") && !signal?.aborted) rememberBookRecord(data as BookRecord);
  return { data, offline: !local };
}

export function bookError(error: unknown) {
  const code = error instanceof ApiRequestError ? error.code : "";
  return t(code === "book_data_missing" ? "reference.missing"
    : code === "not_found" ? "reference.notFound"
    : code === "offline_missing" ? "reference.offlineMissing" : "reference.failed");
}

export function useBookRequest<T>(path: string | null, delay = 0, retain = false) {
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!path) return;
    const update = () => refresh(value => value + 1);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    if (path.endsWith("/availability")) window.addEventListener("dmsp-book-cache", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("dmsp-book-cache", update);
    };
  }, [path]);
  const [state, setState] = useState<RequestState<T>>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      requestBook<T>(path, controller.signal).then(result => {
        if (!controller.signal.aborted) setState({ path, ...result });
      }, error => {
        if (!controller.signal.aborted) setState({ path, error: bookError(error) });
      });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, delay, revision]);
  return state?.path === path ? { ...state, stale: false }
    : path && retain && state?.data ? { ...state, stale: true } : undefined;
}
