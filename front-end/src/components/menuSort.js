import { isValidElement } from "react";

// ---------------------------------------------------------------------------
// The side menu's submenus in alphabetical order (3 Dec 2026): the entries
// inside each section, and the entries inside those, by the words each shows
// (numbers in order, so 2024 · 2025 · 2026 come before the letters). The main
// menu — the sections themselves — keeps the order SideMenu gives it
// (sortSubmenus).
//
// Two exceptions inside a submenu, so it still reads from the top:
//   Dashboard              first wherever it is — the home of the section
//   Healthcare Industries  after the provinces it is drawn from
// ---------------------------------------------------------------------------

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
// What a label is not: its hover actions and the active year's dot.
const SKIP = /\b(menu-item-actions|year-active-dot)\b/;

/** The words a label shows, read from its elements (not its buttons). */
export function labelText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(labelText).join("");
  if (isValidElement(node)) {
    if (SKIP.test(String(node.props?.className || ""))) return "";
    return labelText(node.props?.children);
  }
  return "";
}

const rank = (item, text) => (/^dashboard$/i.test(text) ? 0 : /\bhealthcare-entry\b/.test(item.className || "") ? 2 : 1);

/** The items, and every level under them, in alphabetical order. */
export function sortMenuItems(items) {
  if (!Array.isArray(items)) return items;
  return items
    .filter(Boolean)
    .map((item) => {
      const text = labelText(item.label).replace(/\s+/g, " ").trim();
      const next = item.children ? { ...item, children: sortMenuItems(item.children) } : item;
      return { item: next, text, rank: rank(item, text) };
    })
    .sort((a, b) => a.rank - b.rank || collator.compare(a.text, b.text))
    .map((x) => x.item);
}

/** The main menu as given, every submenu under it in alphabetical order. */
export function sortSubmenus(items) {
  if (!Array.isArray(items)) return items;
  return items.filter(Boolean).map((item) => (item.children ? { ...item, children: sortMenuItems(item.children) } : item));
}
