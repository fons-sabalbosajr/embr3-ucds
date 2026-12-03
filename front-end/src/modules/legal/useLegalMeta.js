import { useMemo } from "react";
import { businessKinds, municipalitiesOf, presidingOfficers } from "./builtIn";
import { useLegalMetaCore } from "./legalMetaCore";

export { LEGAL_META_KEY } from "./legalMetaCore";

// ---------------------------------------------------------------------------
// What every Legal Docket page is drawn from: the provinces, the sections and
// fields of a case (server modules/legal/services/schema.js), the settings
// (the dropdowns' lists), the year containers, and the account's access —
// with each field's choices, the app's built-in lists first (builtIn.js).
// The menu, alarm and Drive gate use legalMetaCore, without those lists.
// ---------------------------------------------------------------------------

export function useLegalMeta(options) {
  const core = useLegalMetaCore(options);
  const { meta, field, province } = core;
  const choices = useMemo(() => {
    if (!meta) return undefined;
    /** A field's choices for a province (its list; the province's own PEMU among the handlers). */
    return (f, provinceKey) => {
      const def = typeof f === "string" ? field[f] : f;
      if (!def?.list) return [];
      if (def.list === "municipalities") return municipalitiesOf(province[provinceKey]?.label, meta.settings.municipalities?.[provinceKey] || []);
      if (def.key === "tcPresiding") return presidingOfficers(meta.settings.lists?.tcPresiding || []);
      if (def.list === "industryClasses") return businessKinds();
      const list = meta.settings.lists?.[def.list] || [];
      if (def.key === "caseHandler" && provinceKey) return [...new Set([`PEMU ${province[provinceKey]?.label.toUpperCase()}`, ...list])];
      return list;
    };
  }, [meta, field, province]);
  return { ...core, choices };
}
