import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

// ---------------------------------------------------------------------------
// The Legal Docket in real time (3 Dec 2026): when anyone changes the docket
// (server modules/legal/services/legalLive.js → the socket → Universe →
// "legal:changed"), every open Legal Docket query reads again — the
// dashboard, the tables, the TC calendar, the counts, the menu's badges.
// A burst of changes (an import, VERA's fixes) is read once.
// ---------------------------------------------------------------------------

export const LEGAL_CHANGED = "legal:changed";

export default function LegalLive() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let t = null;
    const onChanged = () => {
      clearTimeout(t);
      t = setTimeout(() => queryClient.invalidateQueries({ queryKey: ["legal"] }), 600);
    };
    window.addEventListener(LEGAL_CHANGED, onChanged);
    return () => {
      clearTimeout(t);
      window.removeEventListener(LEGAL_CHANGED, onChanged);
    };
  }, [queryClient]);
  return null;
}
