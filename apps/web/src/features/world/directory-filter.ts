import { useEffect, useRef, useState } from "react";
import { useNavigationType, useSearchParams } from "react-router-dom";
import { ENTITY_TYPES, type EntityType } from "@dmsp/shared";

const names = ["q", "types"] as const;

/** The directory's part of the URL, ready to append to a `worldUrl`: "&q=inn&types=shop", or "". */
export function directoryFilter(params: URLSearchParams) {
  const kept = new URLSearchParams();
  for (const name of names) {
    const value = params.get(name);
    if (value) kept.set(name, value);
  }
  return kept.size ? "&" + kept : "";
}

const activeTypes = (params: URLSearchParams) => ENTITY_TYPES.filter(type => params.get("types")?.split(",").includes(type));

/** The type the directory is filtered to, so a new entry starts as one of those. */
export const filteredType = (params: URLSearchParams): EntityType | undefined => activeTypes(params)[0];

/**
 * Search text and types of the World directory, kept in the URL like the campaign tree's `q` and `types`.
 * `current` is the open entry: links inside entries do not know the filter, so following one keeps it.
 */
export function useDirectoryFilter(current: string | undefined) {
  const [params, setParams] = useSearchParams();
  const followed = useNavigationType() === "PUSH" && current !== undefined;
  const last = useRef("");
  const inUrl = directoryFilter(params);
  const filter = inUrl || (followed ? last.current : "");
  const active = new URLSearchParams(filter);
  const query = active.get("q") ?? "";
  const types = activeTypes(active);

  function write(change: Partial<Record<(typeof names)[number], string>>) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      for (const [name, value] of Object.entries({ q: active.get("q"), types: active.get("types"), ...change })) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      return next;
    }, { replace: true });
  }

  useEffect(() => {
    last.current = filter;
    if (filter !== inUrl) write({});
  }, [filter, inUrl]);

  // The input keeps its own text: the router answers later than React needs for a controlled input.
  const [search, setSearch] = useState(query);
  const written = useRef(query);
  useEffect(() => {
    if (query === written.current) return;
    written.current = query;
    setSearch(query);
  }, [query]);
  useEffect(() => {
    if (search === written.current) return;
    const timer = window.setTimeout(() => {
      written.current = search;
      write({ q: search });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [search, params]);

  return { filter, query: query.trim(), types, search, setSearch, setTypes: (next: EntityType[]) => write({ types: next.join() }) };
}
