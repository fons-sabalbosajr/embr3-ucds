// The categorical palette for identities on a chart (a kind of document, an
// AI model): a fixed order, the same hue for the same thing whatever else is
// shown, validated for colour-vision deficiency on the light and the dark
// surface (the dataviz reference palette). Seven slots; beyond them, "Other".
export const CATEGORICAL = {
  light: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7"],
  dark: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9"],
};

// For bar charts with more categories than seven (sections in charge, the
// lists beside the provinces): seven more hues after the first seven. A bar's
// label always names it, so colour is never the only key.
export const EXTENDED = {
  light: [...CATEGORICAL.light, "#0f8fa6", "#b3542f", "#7a5af5", "#5c7a29", "#c2410c", "#a21caf", "#64748b"],
  dark: [...CATEGORICAL.dark, "#22a7bd", "#cf6a43", "#9a84ff", "#7d9c3f", "#e5672b", "#c447cf", "#94a3b8"],
};

// The seven provinces keep one colour each on every chart.
const PROVINCE_SLOT = { aurora: 0, bataan: 1, bulacan: 2, "nueva ecija": 3, pampanga: 4, tarlac: 5, zambales: 6 };
export const provinceSlot = (label) => PROVINCE_SLOT[String(label || "").replace(/_/g, " ").trim().toLowerCase()];
