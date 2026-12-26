import { API_BASE, type ApiError } from "@dmsp/shared";

/** Thin fetch wrapper used by every feature. Throws `ApiRequestError` on non-2xx. */
export class ApiRequestError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("x-dmsp-client", "web"); // Other sites cannot send it, see the server's cross-site check.
  if (init?.body !== undefined && !(init.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const res = await fetch(API_BASE + path, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiError | null;
    throw new ApiRequestError(res.status, body?.error.code ?? "http_error", body?.error.message ?? res.statusText);
  }
  return (await res.json()) as T;
}
