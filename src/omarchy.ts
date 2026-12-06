/** The Omarchy theme palette, as the backend reads it from `colors.toml`. */
export type OmarchyPalette = {
  light: boolean;
  colors: Record<string, string>;
};

/** Every variable `paletteVars` may set, so switching back to built-in colors can clear them all. */
export const PALETTE_VARS = [
  "--bg",
  "--raised",
  "--tab-active",
  "--text",
  "--muted",
  "--faint",
  "--line",
  "--selection",
  "--mark",
  "--caret",
  "--accent",
  "--danger",
  "--syn-comment",
  "--syn-keyword",
  "--syn-control",
  "--syn-number",
  "--syn-string",
  "--syn-escape",
  "--syn-regexp",
  "--syn-type",
  "--syn-function",
  "--syn-property",
  "--syn-variable",
  "--syn-operator",
  "--syn-bracket",
  "--syn-heading",
  "--syn-link",
  "--syn-tag",
  "--syn-attribute",
  "--syn-invalid",
] as const;

export type PaletteVar = (typeof PALETTE_VARS)[number];

/** `pct` of `color` over the background, for the in-between shades a theme doesn't name. */
function mix(color: string, pct: number): string {
  return `color-mix(in srgb, ${color} ${pct}%, var(--bg))`;
}

/**
 * Map a theme's palette onto the editor's CSS variables. Background and text
 * come straight from the theme; panel, border and dim-text shades are mixed from
 * them, so they keep the same contrast on every theme, light or dark.
 */
export function paletteVars(palette: OmarchyPalette): Record<PaletteVar, string> {
  const c = palette.colors;
  const fg = c.foreground;
  const pick = (...keys: string[]): string => {
    for (const key of keys) if (c[key]) return c[key];
    return fg;
  };
  const accent = pick("accent", "blue");
  return {
    "--bg": c.background,
    "--text": fg,
    "--raised": mix(fg, 11),
    "--tab-active": mix(fg, 7),
    "--muted": mix(fg, 70),
    "--faint": mix(fg, 45),
    "--line": mix(fg, 15),
    "--selection": c.selection ?? mix(accent, 30),
    "--mark": fg,
    "--caret": pick("cursor", "foreground"),
    "--accent": accent,
    "--danger": pick("red"),
    "--syn-comment": mix(fg, 50),
    "--syn-keyword": pick("magenta"),
    "--syn-control": pick("magenta"),
    "--syn-number": pick("orange", "yellow"),
    "--syn-string": pick("green"),
    "--syn-escape": pick("orange", "yellow"),
    "--syn-regexp": pick("red"),
    "--syn-type": pick("yellow"),
    "--syn-function": pick("blue"),
    "--syn-property": pick("cyan"),
    "--syn-variable": fg,
    "--syn-operator": mix(fg, 80),
    "--syn-bracket": mix(fg, 80),
    "--syn-heading": accent,
    "--syn-link": pick("cyan"),
    "--syn-tag": pick("red"),
    "--syn-attribute": pick("yellow"),
    "--syn-invalid": pick("red"),
  };
}
