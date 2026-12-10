// Diamond pricing by carat, colour and clarity. Made-up sample data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLARITIES,
  COLOURS,
  bandFor,
  clarityGradeFor,
  colourGradeFor,
  diamondValue,
  newBand,
  normalizeDiamonds,
  parseGridText,
} from "../app/lib/diamonds.js";
import {
  buildPlan,
  karatPrices,
  normalizeSettings,
} from "../app/lib/pricing.js";

// A sample table: price per carat = base - 10 per colour step - 5 per clarity step.
const grid = (base) =>
  Object.fromEntries(
    COLOURS.map((c, i) => [
      c,
      Object.fromEntries(CLARITIES.map((q, j) => [q, base - i * 10 - j * 5])),
    ]),
  );
const TABLE = {
  enabled: true,
  currency: "USD",
  bands: [
    { from: 0.3, prices: grid(3000) },
    { from: 0, prices: grid(1000) },
    { from: 1, prices: grid(8000) },
  ],
};

test("grades are read from common spellings", () => {
  assert.equal(colourGradeFor("g"), "G");
  assert.equal(colourGradeFor(" Colour: H "), "H");
  assert.equal(colourGradeFor("N"), null);
  assert.equal(colourGradeFor(""), null);
  assert.equal(clarityGradeFor("vvs 1"), "VVS1");
  assert.equal(clarityGradeFor("FL"), "IF");
  assert.equal(clarityGradeFor("SI3"), "SI2");
  assert.equal(clarityGradeFor("VS"), null, "a group is not a single grade");
});

test("normalizeDiamonds sorts bands, keeps empty cells empty", () => {
  const d = normalizeDiamonds({
    ...TABLE,
    bands: [...TABLE.bands, { from: "", prices: {} }, newBand(0.3)],
  });
  assert.deepEqual(
    d.bands.map((b) => b.from),
    [0, 0.3, 1],
  );
  assert.equal(d.currency, "USD");
  const e = normalizeDiamonds({
    enabled: true,
    currency: "store",
    bands: [newBand(0)],
  });
  assert.equal(e.bands[0].prices.D.IF, "");
  assert.equal(e.currency, "store");
  assert.deepEqual(normalizeDiamonds(undefined), {
    enabled: false,
    currency: "USD",
    bands: [],
  });
});

test("band uses the size of ONE stone, 'from X ct and up'", () => {
  const d = normalizeDiamonds(TABLE);
  assert.equal(bandFor(d.bands, 0.05).from, 0);
  assert.equal(bandFor(d.bands, 0.3).from, 0.3);
  assert.equal(bandFor(d.bands, 2).from, 1);
  // 10 stones, 1 ct in total -> 0.1 ct each -> small-stone band.
  const v = diamondValue(
    d,
    { carat: 1, count: 10, colour: "D", clarity: "IF" },
    1,
  );
  assert.equal(v.band, 0);
  assert.equal(v.value, 1000);
  // one 1 ct stone -> 1 ct band.
  assert.equal(
    diamondValue(d, { carat: 1, count: 1, colour: "D", clarity: "IF" }, 1)
      .value,
    8000,
  );
});

test("value = total carats x price per carat of the exact grade, converted from USD", () => {
  const d = normalizeDiamonds(TABLE);
  // G = 3 steps, VS1 = 3 steps -> 3000 - 30 - 15 = 2955 USD/ct; rate 50.
  const v = diamondValue(
    d,
    { carat: 0.5, count: 1, colour: "G", clarity: "VS1" },
    50,
  );
  assert.equal(v.typedPerCarat, 2955);
  assert.equal(v.pricePerCarat, 2955 * 50);
  assert.equal(v.value, 0.5 * 2955 * 50);
  const store = normalizeDiamonds({ ...TABLE, currency: "store" });
  assert.equal(
    diamondValue(store, { carat: 0.5, colour: "G", clarity: "VS1" }, 50).value,
    0.5 * 2955,
  );
});

test("never guesses: missing grade, empty price or missing rate is an error", () => {
  const d = normalizeDiamonds(TABLE);
  assert.match(
    diamondValue(d, { carat: 0.5, clarity: "VS1" }, 1).error,
    /colour/,
  );
  assert.match(
    diamondValue(d, { carat: 0.5, colour: "G", clarity: "XX" }, 1).error,
    /clarity/,
  );
  const holes = normalizeDiamonds({ enabled: true, bands: [newBand(0)] });
  assert.match(
    diamondValue(holes, { carat: 0.5, colour: "G", clarity: "VS1" }, 1).error,
    /No diamond price/,
  );
  assert.match(
    diamondValue(d, { carat: 0.5, colour: "G", clarity: "VS1" }, 0).error,
    /exchange rate/,
  );
  assert.equal(diamondValue(d, { carat: 0 }, 1), null);
});

test("paste a 10 x 10 grid from a spreadsheet", () => {
  const header = ["", ...CLARITIES].join("\t");
  const body = COLOURS.map((c, i) =>
    [c, ...CLARITIES.map((_, j) => `${5 + i},${j}00`)].join("\t"),
  );
  const res = parseGridText([header, ...body].join("\n"));
  assert.equal(res.error, undefined);
  assert.equal(res.prices.D.IF, 5000);
  assert.equal(res.prices.M.I3, 14900);
  const plain = COLOURS.map(() => CLARITIES.map(() => "10").join(" ")).join(
    "\n",
  );
  assert.equal(parseGridText(plain).prices.H.SI1, 10);
  assert.match(parseGridText("1 2 3").error, /Expected 10 rows/);
  const short = COLOURS.map(() => "1 2 3").join("\n");
  assert.match(parseGridText(short).error, /expected 10/);
});

// ---------------------------------------------------------------------------
// In the price plan
// ---------------------------------------------------------------------------
const LIVE = { usdPerOunce: 3110.34768, usdRate: 2, silverUsdPerOunce: 31.1 };
// 24K = 200 per gram, 18K = 150 per gram, 1 USD = 2 store currency.

const ring = (id, meta) => ({
  id: `gid://shopify/Product/${id}`,
  title: `Ring 18k 4g ${id}`,
  productType: "",
  tags: [],
  metafields: meta.map(([key, value, namespace = "custom"]) => ({
    key,
    value,
    namespace,
  })),
  variants: [
    {
      id: `gid://shopify/ProductVariant/${id}`,
      title: "",
      sku: "",
      price: "1",
      weightGrams: 4,
    },
  ],
});

const plan = (extra = {}, products) => {
  const s = normalizeSettings({
    currency: "XYZ",
    rounding: "0.01",
    makingDefault: { rates: { 18: 10 }, discount: { type: "pct", value: 0 } },
    activeFormulaId: "fullcost",
    diamonds: TABLE,
    ...extra,
  });
  return buildPlan(products, s, karatPrices(LIVE, s));
};

const DIAMOND_RING = ring(1, [
  ["diamond_carat", "0.5"],
  ["diamond_count", "10"],
  ["diamond_colour", "G"],
  ["diamond_clarity", "VS1", "gold_price"],
]);

test("buildPlan adds the diamond value through stone_cost", () => {
  const p = plan({}, [DIAMOND_RING]);
  assert.equal(p.skipped.length, 0);
  const r = p.rows[0];
  // 0.05 ct stones -> band 0: 1000 - 30 - 15 = 955 USD/ct x 2 = 1910/ct x 0.5 ct = 955.
  assert.equal(r.diamond.value, 955);
  assert.equal(r.stoneCost, 955);
  assert.equal(r.newPrice, 4 * 150 + 4 * 10 + 955);
});

test("a product's own stone_cost wins over the table", () => {
  const p = plan({}, [
    ring(2, [
      ["diamond_carat", "0.5"],
      ["diamond_colour", "G"],
      ["diamond_clarity", "VS1"],
      ["stone_cost", "300"],
    ]),
  ]);
  assert.equal(p.rows[0].diamond, null);
  assert.equal(p.rows[0].newPrice, 4 * 150 + 4 * 10 + 300);
});

test("missing grade skips the product with a reason", () => {
  const p = plan({}, [
    ring(3, [
      ["diamond_carat", "0.5"],
      ["diamond_colour", "G"],
    ]),
  ]);
  assert.equal(p.rows.length, 0);
  assert.equal(p.skipped[0].reason, "Diamond clarity not found");
});

test("table switched off or no diamonds: prices unchanged", () => {
  const off = plan({ diamonds: { ...TABLE, enabled: false } }, [DIAMOND_RING]);
  assert.equal(off.rows[0].newPrice, 4 * 150 + 4 * 10);
  assert.equal(off.rows[0].diamond, null);
  const plainRing = plan({}, [ring(4, [])]);
  assert.equal(plainRing.rows[0].newPrice, 4 * 150 + 4 * 10);
});

test("Classic formula (no stone_cost) ignores diamonds", () => {
  const p = plan({ activeFormulaId: "classic" }, [DIAMOND_RING]);
  assert.equal(p.rows[0].newPrice, 4 * 150 + 4 * 10);
});
