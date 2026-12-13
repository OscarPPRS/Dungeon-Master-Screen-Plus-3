import { z } from "zod";
export { API_BASE, ROUTES } from "./routes.js";

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export type ApiError = z.infer<typeof ApiError>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.string(),
  bookDataLoaded: z.boolean(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
