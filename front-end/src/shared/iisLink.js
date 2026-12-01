import { copyText } from "./copyText";
import { message } from "./feedback";

// ---------------------------------------------------------------------------
// An IIS transaction number's link: the One EMB document tracker.
//
// EMB moved its document tracking to One EMB (one.emb.gov.ph); the old
// iis.emb.gov.ph tracker took the number in its address (?trn_no=), the new
// one does not. Its Document Tracker (/app/documents/tracker, behind the EMB
// sign-in) searches only what is typed in its "Search by IIS No. or
// Subject…" box — the page reads nothing from its address (checked against
// its code, 1 Dec 2026). So a link opens the tracker and puts the number on
// the clipboard, to paste in that box. The number also rides in the address
// (?search=), harmless today, used should the tracker learn to read it.
// ---------------------------------------------------------------------------

export const IIS_TRACKER = "https://one.emb.gov.ph/app/documents/tracker";

/** The tracker's address for an IIS number. */
export const iisTrackerUrl = (no) => `${IIS_TRACKER}?search=${encodeURIComponent(String(no ?? "").trim())}`;

/** Copies the number as the tracker opens, and says to paste it in its search. */
export const copyIisOnOpen = (no) => {
  const value = String(no ?? "").trim();
  if (!value) return;
  copyText(value).then((ok) =>
    message[ok ? "success" : "info"](
      ok
        ? `${value} copied: paste it in One EMB's "Search by IIS No." box (Ctrl+V) and press Enter.`
        : `Search for ${value} in One EMB's "Search by IIS No." box.`,
      5
    )
  );
};

/** Everything an IIS link needs: <a {...iisLinkProps(no)}>{no}</a>. */
export const iisLinkProps = (no) => ({
  href: iisTrackerUrl(no),
  target: "_blank",
  rel: "noopener noreferrer",
  title: `Open the One EMB document tracker; ${String(no ?? "").trim()} is copied to paste in its search`,
  onClick: (e) => {
    e.stopPropagation();
    copyIisOnOpen(no);
  },
});
