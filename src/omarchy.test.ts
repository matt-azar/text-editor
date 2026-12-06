import assert from "node:assert/strict";
import { test } from "node:test";
import { PALETTE_VARS, paletteVars } from "./omarchy.ts";

const everforest = {
  light: false,
  colors: {
    accent: "#7fbbb3",
    selection: "#3d484d",
    background: "#2d353b",
    foreground: "#d3c6aa",
    red: "#e67e80",
    green: "#a7c080",
    magenta: "#d699b6",
  },
};

test("palette sets every variable", () => {
  const vars = paletteVars(everforest);
  assert.deepEqual(Object.keys(vars).sort(), [...PALETTE_VARS].sort());
  for (const value of Object.values(vars)) assert.ok(value);
});

test("palette takes theme colors directly", () => {
  const vars = paletteVars(everforest);
  assert.equal(vars["--bg"], "#2d353b");
  assert.equal(vars["--text"], "#d3c6aa");
  assert.equal(vars["--selection"], "#3d484d");
  assert.equal(vars["--syn-string"], "#a7c080");
  assert.equal(vars["--danger"], "#e67e80");
});

test("missing theme colors fall back without breaking", () => {
  const vars = paletteVars({ light: true, colors: { background: "#ffffff", foreground: "#222222" } });
  assert.equal(vars["--syn-type"], "#222222");
  assert.equal(vars["--caret"], "#222222");
  assert.match(vars["--selection"], /color-mix/);
});
