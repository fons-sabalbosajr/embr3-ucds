import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getMeta } from "./legalService";

// ---------------------------------------------------------------------------
// The Legal Docket's meta, without the dropdowns' built-in lists (3 Dec 2026):
// what the side menu, the TC alarm and the Drive gate read on every signed-in
// screen. The lists (places, officers, industry classes) are heavy and only
// the Legal Docket's own screens need them: useLegalMeta adds them, so they
// load with those screens and stay out of the main bundle.
// ---------------------------------------------------------------------------

export const LEGAL_META_KEY = ["legal", "meta"];
const LEVELS = ["none", "view", "edit", "manage"];

export function useLegalMetaCore({ enabled = true } = {}) {
  const query = useQuery({ queryKey: LEGAL_META_KEY, queryFn: getMeta, staleTime: 5 * 60 * 1000, enabled });
  const meta = query.data || null;
  const derived = useMemo(() => {
    if (!meta) return {};
    const field = Object.fromEntries(meta.fields.map((f) => [f.key, f]));
    const province = Object.fromEntries(meta.provinces.map((p) => [p.key, p]));
    const can = (level) => LEVELS.indexOf(meta.access) >= LEVELS.indexOf(level);
    return { field, province, can };
  }, [meta]);
  return { ...query, meta, ...derived };
}
