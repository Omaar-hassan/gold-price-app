// Making-charge groups: the new rules, and regression tests proving that stores saved
// before groups existed (Local / Imported making charges) get EXACTLY the same prices.
// All data here is made-up sample data, not taken from any real store.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPlan,
  karatPrices,
  makingCharge,
  makingGroupFor,
  makingTag,
  normalizeSettings,
} from "../app/lib/pricing.js";
import * as legacy from "./legacy/pricing-v1.js";

const LIVE = { usdPerOunce: 3110.34768, usdRate: 50, silverUsdPerOunce: 31.1 };

// ---------------------------------------------------------------------------
// Sample catalogue: every way the old code found (or did not find) an origin.
// ---------------------------------------------------------------------------
let n = 0;
const product = (title, { tags = [], type = "", meta = [], variants } = {}) => {
  n++;
  return {
    id: `gid://shopify/Product/${n}`,
    title,
    productType: type,
    tags,
    metafields: meta.map(([key, value, namespace = "custom"]) => ({
      key,
      value,
      namespace,
    })),
    variants: (
      variants || [{ title: "", sku: "", grams: 5, price: 20000 }]
    ).map((v, i) => ({
      id: `gid://shopify/ProductVariant/${n}${i}`,
      title: v.title || "",
      sku: v.sku || "",
      price: String(v.price ?? 20000),
      weightGrams: v.grams ?? 0,
    })),
  };
};

const CATALOGUE = [
  // origin from the title (English and Arabic)
  product("Ring 21k Local", { variants: [{ grams: 4.25 }, { grams: 7 }] }),
  product("Italian chain 18k", { variants: [{ grams: 12.5 }] }),
  product("خاتم ذهب عيار 21 محلي", { variants: [{ grams: 3.1 }] }),
  product("سلسلة مستورد 18k", { variants: [{ grams: 9 }] }),
  // origin from tags / product type
  product("Bangle 21k", {
    tags: ["Imported", "sale"],
    variants: [{ grams: 15 }],
  }),
  product("Pendant 24k", { type: "Local gold", variants: [{ grams: 2 }] }),
  // origin from a metafield (any namespace) and from the app's own Fix metafield
  product("Earrings 21k", {
    meta: [["origin", "imported"]],
    variants: [{ grams: 3 }],
  }),
  product("Bracelet 18k", {
    meta: [["origin", "local", "gold_price"]],
    variants: [{ grams: 8.8 }],
  }),
  // NO origin anywhere (the "unknown origin" setting decides)
  product("Plain ring 21k", { variants: [{ grams: 5 }, { grams: 6.5 }] }),
  product("Gold coin 24k", { variants: [{ grams: 8 }] }),
  // the product's own making charge (metafield) and other per-product costs
  product("Custom ring 21k Local", {
    meta: [
      ["making_charge", "175"],
      ["stone_cost", "1200"],
    ],
    variants: [{ grams: 6 }],
  }),
  product("Wedding band 18k", {
    meta: [
      ["workmanship", "90"],
      ["wastage_pct", "3"],
    ],
    variants: [{ grams: 4 }],
  }),
  // silver
  product("Silver ring 925 imported", {
    variants: [{ grams: 10, price: 900 }],
  }),
  product("Sterling bowl", { variants: [{ grams: 200, price: 9000 }] }),
  // skipped for other reasons: no karat, no weight, purity switched off
  product("Mystery item", { variants: [{ grams: 3 }] }),
  product("Ring 21k imported", { variants: [{ grams: 0 }] }),
  product("Ring 14k local", { variants: [{ grams: 3 }] }),
];

// Old-style saved settings (before groups), as stores have them today.
const MAKING = {
  24: { local: 40, imported: 120 },
  22: { local: 60, imported: 150 },
  21: { local: 85.5, imported: 260 },
  18: { local: 110, imported: 310.25 },
  S925: { local: 4, imported: 9.5 },
  S999: { local: 3, imported: 7 },
};
const BASE = {
  making: MAKING,
  includeKarats: ["24", "22", "21", "18", "S925", "S999"],
  rounding: "5",
  warnChangePct: 20,
};
const SCENARIOS = [];
for (const unknownOrigin of ["skip", "local", "imported"])
  for (const activeFormulaId of [
    "classic",
    "wastage",
    "egypt",
    "fullcost",
    "makingpct",
  ])
    SCENARIOS.push({
      ...BASE,
      unknownOrigin,
      activeFormulaId,
      discountPerPiece: 150,
      wastagePct: 2,
      makingPct: 8,
      fixedFee: 25,
      profitPct: 12,
    });
SCENARIOS.push(
  {
    ...BASE,
    unknownOrigin: "local",
    vat: { enabled: true, pct: 14, basis: "workmanship" },
    activeFormulaId: "egypt",
  },
  {
    ...BASE,
    unknownOrigin: "imported",
    vat: { enabled: true, pct: 5, basis: "total" },
    rounding: "0.01",
  },
  { ...BASE, unknownOrigin: "skip", minPricePerPiece: 30000 },
  {
    ...BASE,
    unknownOrigin: "local",
    discountPerPiece: 5000,
    minMetalValue: true,
  },
  {
    ...BASE,
    unknownOrigin: "local",
    discountPerPiece: 5000,
    minMetalValue: false,
  },
  { ...BASE, unknownOrigin: "imported", includeKarats: ["21"] },
  { making: { 21: { local: 50 } } }, // a store that saved only one value
);

// What a price row must keep: which variants are priced, at what price, and why the
// others are skipped (the only wording change: "Origin not found").
const priced = (plan) =>
  plan.rows.map((r) => ({
    variantId: r.variantId,
    newPrice: r.newPrice,
    preVat: r.preVat,
    vat: r.vat,
    makingPerGram: r.makingPerGram,
    flagged: r.flagged,
    unchanged: r.unchanged,
  }));
const skippedOf = (plan) =>
  plan.skipped.map((s) => ({
    variantId: s.variantId,
    reason:
      s.reason === "No making group found" ? "Origin not found" : s.reason,
  }));

test("regression: old Local/Imported stores get exactly the same prices", () => {
  let compared = 0;
  for (const [i, saved] of SCENARIOS.entries()) {
    for (const taxesIncluded of [true, false]) {
      const oldS = legacy.normalizeSettings(saved);
      const newS = normalizeSettings(saved);
      const oldPlan = legacy.buildPlan(
        CATALOGUE,
        oldS,
        legacy.karatPrices(LIVE, oldS),
        { taxesIncluded },
      );
      const newPlan = buildPlan(CATALOGUE, newS, karatPrices(LIVE, newS), {
        taxesIncluded,
      });
      assert.equal(newPlan.formulaError, oldPlan.formulaError);
      assert.deepEqual(priced(newPlan), priced(oldPlan), `scenario ${i}`);
      assert.deepEqual(skippedOf(newPlan), skippedOf(oldPlan), `scenario ${i}`);
      compared += oldPlan.rows.length;
    }
  }
  assert.ok(compared > 300, `compared ${compared} prices`);
});

test("regression: products keep their old group without any new tag", () => {
  const s = normalizeSettings({ ...BASE, unknownOrigin: "skip" });
  const plan = buildPlan(CATALOGUE, s, karatPrices(LIVE, s));
  const groupOf = (title) =>
    plan.rows.find((r) => r.productTitle === title)?.groupName;
  assert.equal(groupOf("Ring 21k Local"), "Local");
  assert.equal(groupOf("Italian chain 18k"), "Imported");
  assert.equal(groupOf("خاتم ذهب عيار 21 محلي"), "Local");
  assert.equal(groupOf("سلسلة مستورد 18k"), "Imported");
  assert.equal(groupOf("Bangle 21k"), "Imported");
  assert.equal(groupOf("Pendant 24k"), "Local");
  assert.equal(groupOf("Earrings 21k"), "Imported");
  assert.equal(groupOf("Bracelet 18k"), "Local");
  // unknown origin + "skip": still skipped
  assert.ok(
    plan.skipped.some(
      (r) =>
        r.productTitle === "Plain ring 21k" &&
        r.reason === "No making group found",
    ),
  );
});

test("migration: Local/Imported become two groups; unknown origin becomes Default", () => {
  const skip = normalizeSettings({ making: MAKING, unknownOrigin: "skip" });
  assert.deepEqual(
    skip.makingGroups.map((g) => [
      g.name,
      g.tag,
      g.legacyOrigin,
      g.rates["21"],
    ]),
    [
      ["Local", "making:local", "local", 85.5],
      ["Imported", "making:imported", "imported", 260],
    ],
  );
  assert.equal(skip.ungrouped, "skip");
  assert.equal(skip.makingDefault.discount.value, 0);
  assert.equal(skip.makingGroups[0].discount.value, ""); // = use Default's (0)
  const imp = normalizeSettings({ making: MAKING, unknownOrigin: "imported" });
  assert.equal(imp.ungrouped, "default");
  assert.equal(imp.makingDefault.rates["18"], 310.25);
  const loc = normalizeSettings({ making: MAKING, unknownOrigin: "local" });
  assert.equal(loc.makingDefault.rates["18"], 110);
  // the old values are kept as saved (an older app version can still read them)
  assert.deepEqual(loc.making["21"], { local: 85.5, imported: 260 });
  // saving and loading again changes nothing
  assert.deepEqual(normalizeSettings(JSON.parse(JSON.stringify(loc))), loc);
  // a store that never saved settings starts with no groups
  const fresh = normalizeSettings({});
  assert.deepEqual(fresh.makingGroups, []);
  assert.equal(fresh.ungrouped, "default");
});

// ---------------------------------------------------------------------------
// New rules
// ---------------------------------------------------------------------------

const GROUPED = normalizeSettings({
  makingDefault: {
    rates: { 21: 100, 18: 120 },
    discount: { type: "pct", value: 10 },
  },
  makingGroups: [
    {
      name: "Italian",
      tag: "making:italian",
      rates: { 21: 300 },
      discount: { type: "fixed", value: 50 },
    },
    // no own rate for 21K and no own discount -> Default's for both
    { name: "Handmade", rates: { 18: 400 }, discount: { value: "" } },
    {
      name: "Clearance",
      rates: { 21: 200 },
      discount: { type: "pct", value: 100 },
    },
  ],
  includeKarats: ["21", "18"],
  rounding: "0.01",
  discountPerPiece: 30,
});

test("group tags are cleaned and kept unique", () => {
  assert.equal(makingTag("Italian Handmade"), "making:italian-handmade");
  assert.equal(makingTag("making: Turkish"), "making:turkish");
  assert.equal(makingTag("إيطالي"), "making:إيطالي");
  assert.equal(makingTag("  "), "");
  const s = normalizeSettings({
    makingGroups: [
      { name: "A", tag: "making:x" },
      { name: "B", tag: "X" }, // same tag -> dropped
      { name: "C", tag: "making:default" }, // reserved -> dropped
      { name: "", tag: "y" }, // no name -> dropped
    ],
  });
  assert.deepEqual(
    s.makingGroups.map((g) => g.name),
    ["A"],
  );
  assert.equal(GROUPED.makingGroups[1].tag, "making:handmade");
});

test("a product joins a group by tag; making:default and no tag use Default", () => {
  const p = (tags) => ({ tags });
  assert.equal(
    makingGroupFor(p(["Making:Italian"]), null, GROUPED).group.name,
    "Italian",
  );
  assert.equal(
    makingGroupFor(p(["making:default"]), "imported", GROUPED).group,
    null,
  );
  assert.deepEqual(makingGroupFor(p(["new"]), null, GROUPED), {
    group: null,
    matchedBy: null,
  });
  // old origin detection only applies to groups made from Local / Imported
  assert.equal(makingGroupFor(p([]), "imported", GROUPED).group, null);
  const migrated = normalizeSettings({ making: MAKING, unknownOrigin: "skip" });
  assert.equal(
    makingGroupFor(p([]), "imported", migrated).group.name,
    "Imported",
  );
  // an explicit tag beats the old detection
  assert.equal(
    makingGroupFor(p(["making:default"]), "imported", migrated).group,
    null,
  );
  assert.equal(
    makingGroupFor(p(["making:local"]), "imported", migrated).group.name,
    "Local",
  );
});

test("making discount: % or fixed, group replaces Default, never below 0", () => {
  const [italian, handmade, clearance] = GROUPED.makingGroups;
  // Default: 100 - 10% = 90
  assert.equal(makingCharge(GROUPED, "21", null).perGram, 90);
  // Italian: own rate 300, own fixed 50/g REPLACES Default's 10% -> 250 (not 225)
  const it = makingCharge(GROUPED, "21", italian);
  assert.deepEqual([it.rate, it.discountPerGram, it.perGram], [300, 50, 250]);
  // Handmade: no 21K rate and no discount -> Default's 100 and Default's 10%
  assert.equal(makingCharge(GROUPED, "21", handmade).perGram, 90);
  assert.equal(makingCharge(GROUPED, "18", handmade).perGram, 360);
  // 100% off -> 0, never negative
  assert.equal(makingCharge(GROUPED, "21", clearance).perGram, 0);
  const big = normalizeSettings({
    makingDefault: {
      rates: { 21: 40 },
      discount: { type: "fixed", value: 70 },
    },
  });
  assert.equal(makingCharge(big, "21", null).perGram, 0);
  // % is capped at 100 when saved
  const over = normalizeSettings({
    makingDefault: { discount: { type: "pct", value: 250 } },
  });
  assert.equal(over.makingDefault.discount.value, 100);
});

test("a product's own making charge wins over the group's rate and discount", () => {
  const mc = makingCharge(GROUPED, "21", GROUPED.makingGroups[0], 175);
  assert.deepEqual(
    [mc.perGram, mc.discountPerGram, mc.fromProduct],
    [175, 0, true],
  );
});

test("discounts never touch the metal value and show separately", () => {
  const s = GROUPED;
  const prices = karatPrices(LIVE, s);
  const gram21 = prices.byKarat["21"].price; // 4375
  const items = [
    product("Ring 21k", { tags: ["making:italian"], variants: [{ grams: 5 }] }),
    product("Ring 21k plain", { variants: [{ grams: 5 }] }),
    product("Ring 21k clearance", {
      tags: ["making:clearance"],
      variants: [{ grams: 5 }],
    }),
    product("Ring 21k own", {
      tags: ["making:italian"],
      meta: [["making_charge", "175"]],
      variants: [{ grams: 5 }],
    }),
  ];
  const plan = buildPlan(items, s, prices);
  const row = (t) => plan.rows.find((r) => r.productTitle === t);
  // Classic: metal x weight + making x weight - discount per piece
  const it = row("Ring 21k");
  assert.equal(it.groupName, "Italian");
  assert.equal(it.makingRate, 300);
  assert.deepEqual(it.makingDiscount, { type: "fixed", value: 50 });
  assert.equal(it.makingDiscountPerGram, 50);
  assert.equal(it.makingPerGram, 250);
  assert.equal(it.pieceDiscount, 30);
  assert.equal(it.newPrice, gram21 * 5 + 250 * 5 - 30);
  const plain = row("Ring 21k plain");
  assert.equal(plain.groupName, "Default");
  assert.equal(plain.newPrice, gram21 * 5 + 90 * 5 - 30);
  const own = row("Ring 21k own");
  assert.equal(own.makingFromProduct, true);
  assert.equal(own.newPrice, gram21 * 5 + 175 * 5 - 30);
  // 100% off making + per-piece discount would cut into the metal value: the
  // "never below metal value" safety rule stops that price
  assert.ok(
    plan.skipped.some(
      (r) => r.productTitle === "Ring 21k clearance" && r.belowMinimum,
    ),
  );
  for (const r of plan.rows) assert.ok(r.newPrice >= r.gramPrice * r.weight);
});

test("products with no group can be skipped", () => {
  const s = normalizeSettings({ ...GROUPED, ungrouped: "skip" });
  const plan = buildPlan(
    [product("Ring 21k", { variants: [{ grams: 5 }] })],
    s,
    karatPrices(LIVE, s),
  );
  assert.equal(plan.rows.length, 0);
  assert.equal(plan.skipped[0].reason, "No making group found");
});
