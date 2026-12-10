// Formulas per product category: assignment by tag, collection and manual pick (a
// tag), the clash rule, and proof that stores without assignments get EXACTLY the
// same prices as before. All data here is made-up sample data.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FORMULA_TAG,
  assignedCollectionIds,
  buildPlan,
  formulaCounts,
  formulaFor,
  formulaTag,
  karatPrices,
  normalizeSettings,
} from "../app/lib/pricing.js";
import { planInfo, planSettings } from "../app/lib/plans.js";

const LIVE = { usdPerOunce: 3110.34768, usdRate: 50, silverUsdPerOunce: 31.1 };
const COINS = "gid://shopify/Collection/101";
const BARS = "gid://shopify/Collection/102";
const SALE = "gid://shopify/Collection/103";

let n = 0;
const product = (title, { tags = [], collections, grams = 5 } = {}) => {
  n++;
  return {
    id: `gid://shopify/Product/${n}`,
    title,
    productType: "",
    tags,
    metafields: [],
    ...(collections ? { collectionIds: collections } : {}),
    variants: [
      {
        id: `gid://shopify/ProductVariant/${n}`,
        title: "",
        sku: "",
        price: "20000",
        weightGrams: grams,
      },
    ],
  };
};

const BASE = {
  currency: "EGP",
  makingDefault: {
    rates: { 24: 50, 21: 120, 18: 150 },
    discount: { type: "pct", value: 0 },
  },
  makingGroups: [],
  wastagePct: 10,
  fixedFee: 200,
  profitPct: 5,
  discountPerPiece: 0,
  rounding: "1",
  activeFormulaId: "classic",
};

const withAssignments = (formulaAssignments, extra = {}) =>
  normalizeSettings({ ...BASE, ...extra, formulaAssignments });

const ASSIGNED = [
  {
    formulaId: "wastage",
    tag: "formula:coins",
    collections: [{ id: COINS, title: "Coins" }],
  },
  {
    formulaId: "fullcost",
    tag: "",
    collections: [{ id: BARS, title: "Bars" }],
  },
];

test("formulaTag makes clean tags", () => {
  assert.equal(formulaTag("Gold Coins"), "formula:gold-coins");
  assert.equal(formulaTag("formula: Bars "), "formula:bars");
  assert.equal(formulaTag("  "), "");
});

test("normalize: unknown formulas, repeated tags and shared collections are dropped", () => {
  const s = withAssignments([
    ...ASSIGNED,
    { formulaId: "nope", tag: "formula:x" },
    { formulaId: "wastage", tag: "formula:again" }, // same formula twice
    { formulaId: "makingpct", tag: "formula:coins" }, // tag already used
    { formulaId: "egypt", tag: "formula:default" }, // reserved tag
    {
      formulaId: "classic",
      tag: "formula:rings",
      collections: [
        { id: COINS, title: "Coins" }, // already given to "wastage"
        { id: "not-a-gid", title: "Bad" },
        { id: SALE, title: "Sale" },
      ],
    },
  ]);
  assert.deepEqual(
    s.formulaAssignments.map((a) => [
      a.formulaId,
      a.tag,
      a.collections.map((c) => c.id),
    ]),
    [
      ["wastage", "formula:coins", [COINS]],
      ["fullcost", "formula:full-cost-plus-profit", [BARS]],
      ["classic", "formula:rings", [SALE]],
    ],
  );
  assert.deepEqual(assignedCollectionIds(s), [COINS, BARS, SALE]);
});

test("old settings have no assignments", () => {
  assert.deepEqual(normalizeSettings(BASE).formulaAssignments, []);
  assert.deepEqual(normalizeSettings({}).formulaAssignments, []);
});

test("formulaFor: tag, collection, default, and the clash rule", () => {
  const s = withAssignments(ASSIGNED);
  const pick = (p) => {
    const r = formulaFor(p, s);
    return [r.formula?.id || null, r.matchedBy, Boolean(r.conflict)];
  };
  // nothing -> store default
  assert.deepEqual(pick(product("Ring", { collections: [] })), [
    "classic",
    null,
    false,
  ]);
  // collection
  assert.deepEqual(pick(product("Coin", { collections: [COINS] })), [
    "wastage",
    "collection",
    false,
  ]);
  // tag (case-insensitive)
  assert.deepEqual(
    pick(product("Coin", { tags: ["Formula:Coins"], collections: [] })),
    ["wastage", "tag", false],
  );
  // a tag beats a collection
  assert.deepEqual(
    pick(
      product("Bar tagged coins", {
        tags: ["formula:coins"],
        collections: [BARS],
      }),
    ),
    ["wastage", "tag", false],
  );
  // formula:default beats a collection
  assert.deepEqual(
    pick(
      product("Bar kept on default", {
        tags: [DEFAULT_FORMULA_TAG],
        collections: [BARS],
      }),
    ),
    ["classic", "tag", false],
  );
  // two collections of different formulas -> clash
  const clash = formulaFor(
    product("Coin bar", { collections: [COINS, BARS] }),
    s,
  );
  assert.equal(clash.formula, null);
  assert.match(
    clash.conflict,
    /2 formulas: "With wastage" and "Full cost plus profit"/,
  );
  // two formula tags -> clash, even if a collection would decide
  assert.deepEqual(
    pick(
      product("Two tags", {
        tags: ["formula:coins", "formula:full-cost-plus-profit"],
        collections: [COINS],
      }),
    ),
    [null, "tag", true],
  );
  // a collection with no formula changes nothing
  assert.deepEqual(pick(product("On sale", { collections: [SALE] })), [
    "classic",
    null,
    false,
  ]);
});

test("buildPlan prices each product with its own formula", () => {
  const s = withAssignments(ASSIGNED);
  const prices = karatPrices(LIVE, s);
  const ring = product("Ring 21k", { collections: [], grams: 5 });
  const coin = product("Coin 24k", { collections: [COINS], grams: 8 });
  const bar = product("Bar 24k", {
    tags: ["formula:full-cost-plus-profit"],
    collections: [],
    grams: 10,
  });
  const clash = product("Coin bar 24k", {
    collections: [COINS, BARS],
    grams: 4,
  });
  const plan = buildPlan([ring, coin, bar, clash], s, prices, {
    taxesIncluded: true,
  });
  assert.equal(plan.formulaError, null);
  const row = (p) => plan.rows.find((r) => r.productId === p.id);
  const g21 = prices.byKarat["21"].price;
  const g24 = prices.byKarat["24"].price;

  // classic: metal + making
  assert.equal(row(ring).newPrice, Math.round(g21 * 5 + 120 * 5));
  assert.equal(row(ring).formulaMatchedBy, null);
  // wastage: metal * 1.1 + making
  assert.equal(row(coin).newPrice, Math.round(g24 * 8 * 1.1 + 50 * 8));
  assert.equal(row(coin).formulaName, "With wastage");
  assert.equal(row(coin).formulaMatchedBy, "collection");
  // full cost: (metal * 1.1 + making + fee) * 1.05
  assert.equal(
    row(bar).newPrice,
    Math.round((g24 * 10 * 1.1 + 50 * 10 + 200) * 1.05),
  );
  assert.equal(row(bar).formulaMatchedBy, "tag");
  // the clash is skipped, never guessed
  assert.equal(row(clash), undefined);
  const skipped = plan.skipped.find((r) => r.productId === clash.id);
  assert.equal(skipped.formulaConflict, true);
  assert.match(skipped.reason, /Pick one with Fix/);
});

test("no assignments: exactly the same prices as before (regression)", () => {
  const catalogue = [
    product("Ring 21k", { grams: 4.25 }),
    product("Coin 24k", { tags: ["formula:coins"], grams: 8 }), // tag with no assignment
    product("Chain 18k", { grams: 12.5 }),
  ];
  for (const active of [
    "classic",
    "wastage",
    "fullcost",
    "makingpct",
    "egypt",
  ]) {
    const before = normalizeSettings({ ...BASE, activeFormulaId: active });
    const after = withAssignments([], { activeFormulaId: active });
    const pb = buildPlan(catalogue, before, karatPrices(LIVE, before));
    const pa = buildPlan(catalogue, after, karatPrices(LIVE, after));
    assert.deepEqual(
      pa.rows.map((r) => [r.variantId, r.newPrice]),
      pb.rows.map((r) => [r.variantId, r.newPrice]),
    );
    assert.equal(pa.rows.length, 3);
  }
});

test("collections not loaded: no prices, a clear error instead of a wrong formula", () => {
  const s = withAssignments(ASSIGNED);
  const plan = buildPlan([product("Coin 24k")], s, karatPrices(LIVE, s));
  assert.match(plan.formulaError, /collections could not be read/);
  assert.equal(plan.rows.length, 0);
});

test("tag-only assignments don't need collections loaded", () => {
  const s = withAssignments([{ formulaId: "wastage", tag: "formula:coins" }]);
  const plan = buildPlan(
    [product("Coin 24k", { tags: ["formula:coins"], grams: 8 })],
    s,
    karatPrices(LIVE, s),
  );
  assert.equal(plan.formulaError, null);
  assert.equal(plan.rows[0].formulaId, "wastage");
});

test("an invalid assigned formula skips only its products", () => {
  const s = withAssignments(
    [{ formulaId: "custom-x", tag: "formula:broken" }],
    {
      formulas: [
        {
          id: "custom-x",
          name: "Broken",
          expression: "metal_price * weight +",
        },
      ],
    },
  );
  const ok = product("Ring 21k");
  const broken = product("Odd 21k", { tags: ["formula:broken"] });
  const plan = buildPlan([ok, broken], s, karatPrices(LIVE, s));
  assert.equal(plan.formulaError, null);
  assert.equal(plan.rows.length, 1);
  assert.match(plan.skipped[0].reason, /"Broken" is invalid/);
});

test("formulaCounts counts products per formula and clashes", () => {
  const s = withAssignments(ASSIGNED);
  const c = formulaCounts(
    [
      product("a", { collections: [] }),
      product("b", { collections: [COINS] }),
      product("c", { collections: [COINS] }),
      product("d", { collections: [BARS] }),
      product("e", { collections: [COINS, BARS] }),
    ],
    s,
  );
  assert.deepEqual(c, {
    counts: { classic: 1, wastage: 2, fullcost: 1 },
    conflicts: 1,
    total: 5,
  });
});

test("Pro only: other plans ignore saved assignments", () => {
  const s = withAssignments(ASSIGNED);
  assert.equal(planInfo("pro").canAssignFormula, true);
  assert.equal(planInfo("starter").canAssignFormula, false);
  assert.equal(planInfo("free").canAssignFormula, false);
  assert.deepEqual(planSettings(s, planInfo("starter")).formulaAssignments, []);
  assert.equal(planSettings(s, planInfo("pro")).formulaAssignments.length, 2);
  // saved settings are untouched (they come back on upgrade)
  assert.equal(s.formulaAssignments.length, 2);
});
