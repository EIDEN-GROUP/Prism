/**
 * The Prism mark on a 513 × 700 grid: a ribbon folded into a "P", cut by a rising arrow.
 * Every edge is horizontal, vertical or 45°, except the fold shadows and the tail.
 * Single source for the React logo, the fold artwork and the exported files (scripts/brand).
 */
export const MARK_VIEWBOX = "0 0 513 700";
export const FACETS = [
  { id: "top", kind: "ribbon", points: "157,0 360,0 308,158 0,158" },
  { id: "right", kind: "ribbon", points: "360,0 513,158 513,360 360,517" },
  { id: "bottom", kind: "ribbon", points: "248,359 308,359 360,517 224,517 157,450" },
  { id: "left", kind: "ribbon", points: "0,158 157,215 157,272 0,429" },
  { id: "tail", kind: "ribbon", points: "0,607 157,503 157,700" },
  { id: "top-fold", kind: "fold", points: "360,0 360,158 308,158" },
  { id: "left-fold", kind: "fold", points: "0,158 157,158 157,215" },
  { id: "bottom-fold", kind: "fold", points: "308,359 360,359 360,517" },
  { id: "tail-fold", kind: "fold", points: "0,607 157,450 157,503" },
  { id: "arrow", kind: "arrow", points: "0,429 214,215 157,158 360,158 360,359 304,303 0,607" },
] as const;
export const BRAND = { azure: "#0055A6", azureDark: "#003F7D", fold: "#002B55", lime: "#DDF3A3", limeDark: "#C9E67E", obsidian: "#0A2540" } as const;
