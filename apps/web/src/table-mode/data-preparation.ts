import { createContext } from "react";

export interface TableDataScope {
  campaignId: string;
  sessionId?: string;
}

export type TableDataAvailability =
  | { state: "missing" | "ready" | "error" }
  | { state: "preparing"; percent?: number };

/** T1 owns durable storage and decides which records are usable by Table routes. */
export interface TableDataPreparation {
  inspect(scope: TableDataScope, signal: AbortSignal): Promise<TableDataAvailability>;
  prepare(scope: TableDataScope): Promise<void>;
  subscribe(scope: TableDataScope, onChange: () => void): () => void;
}

export const TableDataPreparationContext = createContext<TableDataPreparation | null>(null);
