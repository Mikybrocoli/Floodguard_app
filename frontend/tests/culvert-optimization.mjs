import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const componentUrl = new URL("../src/components/CulvertOptimizationView.tsx", import.meta.url);
const source = await readFile(componentUrl, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const module = { exports: {} };
new Function("require", "module", "exports", compiled)(createRequire(import.meta.url), module, module.exports);
const { culvertOptions, economicOptions, paretoOptions, recommendOption, optimizationQuery, CulvertOptimizationView } = module.exports;
const metrics = JSON.parse(await readFile(new URL("../../backend/data/spatial/research_metrics.json", import.meta.url), "utf8"));
const metadata = {
  lsg_available: true, c4_available: true,
  gap_e_pareto_front: metrics.five_gaps_physics_surrogate.gap_E_pareto_retrofitting_Q16100,
  culvert_12h_warmstart: metrics.culvert_12h_warmstart,
  paper2_defense_cba: metrics.paper2_defense_cba,
};
const culverts = culvertOptions(metadata, 30000);
assert.equal(culverts.find((row) => row.id === "P-01").dh, 0.2982, "Prefer current 12h measurements over historical values");
const targeted = culverts.find((row) => row.id === "P-02");
const uniform = culverts.find((row) => row.id === "uniform_P-02");
assert.equal(targeted.cost, uniform.cost, "Same span yields the same assumed cost");
assert.ok(targeted.benefit > uniform.benefit, "Targeted and uniform openings retain different flood benefits");
assert.ok(!paretoOptions([targeted, uniform]).includes(uniform), "Dominated uniform design is excluded");
assert.equal(recommendOption(culverts, 0, "benefit"), undefined, "No improvement at zero budget");
const affordable = recommendOption(culverts, targeted.cost, "benefit");
assert.ok(affordable.cost <= targeted.cost);
assert.equal(recommendOption(culverts, Infinity, "bcr"), undefined, "Missing BCR must not become zero-cost infinite benefit");
const historical = culvertOptions({ ...metadata, culvert_12h_warmstart: undefined }, 30000);
assert.equal(historical.find((row) => row.id === "P-01").dh, 0.056);
const economic = economicOptions(metadata);
assert.equal(recommendOption(economic, 2, "bcr").id, "D06_L1_med", "Exclude high-tier options outside the operational envelope");
assert.ok(economic.find((row) => row.id === "D08_L1med_L2_1500").bcr < 1, "Do not inflate low BCR values");
assert.ok(!paretoOptions(economic).some((row) => !row.eligible));
const query = new URLSearchParams(optimizationQuery(targeted));
assert.equal(query.get("p"), "P-02");
assert.equal(query.get("sa"), targeted.alphas.join(","));
assert.equal(query.get("b"), "S2");
assert.equal(query.get("m"), "lsg_hybrid");
assert.equal(new URLSearchParams(optimizationQuery(economic[1])).has("sa"), false, "Let the backend resolve the full portfolio");
for (const uiLang of ["vi", "en"]) {
  const html = renderToStaticMarkup(React.createElement(CulvertOptimizationView, { metadata, uiLang, onApply() {} }));
  assert.ok(html.includes("P-02") && html.includes("uniform_P-02") && html.includes("<svg"));
  assert.ok(!html.includes("NaN"));
}
const empty = renderToStaticMarkup(React.createElement(CulvertOptimizationView, { metadata: null, uiLang: "vi", onApply() {} }));
assert.ok(empty.includes('role="status"'));
console.log("Culvert optimization: 12h data, budgets, Pareto dominance, BCR eligibility, deep links and bilingual rendering passed.");
