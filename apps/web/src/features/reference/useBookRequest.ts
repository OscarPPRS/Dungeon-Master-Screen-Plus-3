import { useEffect, useState } from "react";
import { api, ApiRequestError } from "../../core/api.js";
import { t } from "../../core/i18n.js";

type RequestState<T> = { path: string; data?: T; error?: string };

export function useBookRequest<T>(path: string | null, delay = 0, retain = false) {
  const [state, setState] = useState<RequestState<T>>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<T>(path, { signal: controller.signal }).then(
        data => {
          if (!controller.signal.aborted) setState({ path, data });
        },
        error => {
          if (controller.signal.aborted) return;
          const code = error instanceof ApiRequestError ? error.code : "";
          const key = code === "book_data_missing" ? "reference.missing"
            : code === "not_found" ? "reference.notFound" : "reference.failed";
          setState({ path, error: t(key) });
        },
      );
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, delay]);
  return state?.path === path ? { ...state, stale: false }
    : path && retain && state?.data ? { ...state, stale: true } : undefined;
}
