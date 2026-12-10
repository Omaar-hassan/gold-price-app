// Diamond pricing: carat weight x price per carat, by stone size, colour and clarity.
//
// The store keeps a price table: size bands ("from X ct per stone and up"), each with a
// price per carat for every colour grade (D-M) x clarity grade (IF-I3). A product
// gives its total diamond carats, number of stones, colour and clarity in metafields;
// the stone size (total / count) picks the band, and the diamond value is total
// carats x the price per carat of its cell.
// The value feeds the formula's stone_cost building block.
//
// Pure module: runs in the browser, on the server and in tests.

/** Colour grades in the table, best first. */
export const COLOURS = ["D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];

/** Clarity grades in the table, best first. FL is priced as IF, SI3 as SI2. */
export const CLARITIES = [
  "IF",
  "VVS1",
  "VVS2",
  "VS1",
  "VS2",
  "SI1",
  "SI2",
  "I1",
  "I2",
  "I3",
];
const CLARITY_ALIASES = { FL: "IF", SI3: "SI2", P1: "I1", P2: "I2", P3: "I3" };

export const MAX_DIAMOND_BANDS = 15;

const toNum = (v, fallback = 0) => {
  if (v === "" || v === null || v === undefined) return fallback;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : fallback;
};

const clean = (s) =>
  String(s ?? "")
    .toUpperCase()
    .replace(/\s+/g, "");

/** Colour grade from text: "G", "g", "colour G" -> "G". null when not D to M. */
export function colourGradeFor(text) {
  const t = clean(text).replace(/^(COLOU?R)[:]?/, "");
  return COLOURS.includes(t) ? t : null;
}

/** Clarity grade from text: "VS1", "vvs 2", "FL" -> "IF". null when not recognised. */
export function clarityGradeFor(text) {
  const t = clean(text).replace(/^CLARITY[:]?/, "");
  const g = CLARITY_ALIASES[t] || t;
  return CLARITIES.includes(g) ? g : null;
}

const emptyGrid = () =>
  Object.fromEntries(
    COLOURS.map((c) => [c, Object.fromEntries(CLARITIES.map((q) => [q, ""]))]),
  );

/** A new size band with an empty price grid. */
export const newBand = (from = 0) => ({ from, prices: emptyGrid() });

/**
 * Clean the saved diamond settings.
 * { enabled, currency, bands: [{ from, prices: {colour: {clarity: perCarat | ""}} }] }
 * Bands are sorted by size; an empty cell means "no price" (the product is skipped).
 */
export function normalizeDiamonds(input) {
  const out = {
    enabled: Boolean(input?.enabled),
    // "USD": prices per carat are typed in US dollars and converted with the live
    // rate; "store": typed in the store currency.
    currency: input?.currency === "store" ? "store" : "USD",
    bands: [],
  };
  const seen = new Set();
  for (const b of Array.isArray(input?.bands) ? input.bands : []) {
    if (!b || typeof b !== "object") continue;
    if (b.from === "" || b.from === null || b.from === undefined) continue;
    const from = Math.round(Math.max(0, toNum(b.from, 0)) * 1000) / 1000;
    if (seen.has(from)) continue;
    seen.add(from);
    const prices = emptyGrid();
    for (const c of COLOURS)
      for (const q of CLARITIES) {
        const v = b.prices?.[c]?.[q];
        prices[c][q] =
          v === "" || v === null || v === undefined
            ? ""
            : Math.max(0, toNum(v, 0));
      }
    out.bands.push({ from, prices });
    if (out.bands.length >= MAX_DIAMOND_BANDS) break;
  }
  out.bands.sort((a, b) => a.from - b.from);
  return out;
}

/** The band for a stone size (carats per stone): "from X ct and up". */
export function bandFor(bands, stoneCarat) {
  if (!bands?.length) return null;
  let hit = bands[0];
  for (const b of bands) if (b.from <= stoneCarat + 1e-9) hit = b;
  return hit;
}

/**
 * Diamond value of one piece, in the store currency.
 * stones: { carat (total carats), count (stones, default 1), colour, clarity }
 * usdRate: store currency per 1 USD (needed when prices are typed in USD).
 * Returns { value, pricePerCarat, band, colour, clarity, stoneCarat, ... } or
 * { error } with a reason the product is skipped, or null when the piece has no diamonds.
 * A missing grade or an empty price never guesses: the product is skipped.
 */
export function diamondValue(diamonds, stones, usdRate = 1) {
  const carat = toNum(stones?.carat, 0);
  if (!(carat > 0)) return null;
  const count = Math.max(1, Math.round(toNum(stones?.count, 1)) || 1);
  const colour = colourGradeFor(stones?.colour);
  const clarity = clarityGradeFor(stones?.clarity);
  if (!colour) return { error: "Diamond colour not found" };
  if (!clarity) return { error: "Diamond clarity not found" };
  const stoneCarat = carat / count;
  const band = bandFor(diamonds?.bands, stoneCarat);
  const price = band?.prices?.[colour]?.[clarity];
  if (price === "" || price === undefined || price === null)
    return { error: "No diamond price for this size and grade" };
  const typed = toNum(price, 0);
  const usd = diamonds?.currency !== "store";
  const rate = toNum(usdRate, 0);
  if (usd && !(rate > 0))
    return { error: "No USD exchange rate for diamond prices" };
  const pricePerCarat = usd ? typed * rate : typed;
  return {
    value: Math.round(carat * pricePerCarat * 100) / 100,
    pricePerCarat,
    typedPerCarat: typed,
    typedCurrency: usd ? "USD" : "store",
    band: band.from,
    colour,
    clarity,
    stoneCarat: Math.round(stoneCarat * 10000) / 10000,
    carat,
    count,
  };
}

/**
 * Read a price grid pasted from a spreadsheet: 10 rows (colours D to M, best first),
 * 10 numbers each (clarities IF to I3), separated by tabs, commas, semicolons or
 * spaces. A first row of clarity names and a first column of colour letters are
 * ignored. Thousands separators like "5,400" in tab-separated text are fine.
 * Returns { prices } or { error }.
 */
export function parseGridText(text) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rows = [];
  for (const line of lines) {
    const cells = (
      line.includes("\t") ? line.split("\t") : line.split(/[;,\s]+/)
    )
      .map((c) => c.trim())
      .filter((c) => c !== "");
    if (cells.length && COLOURS.includes(cells[0].toUpperCase())) cells.shift();
    if (!cells.length) continue;
    // A header row of clarity names.
    if (cells.every((c) => clarityGradeFor(c))) continue;
    rows.push(cells);
  }
  if (rows.length !== COLOURS.length)
    return {
      error: `Expected ${COLOURS.length} rows (colours D to M), found ${rows.length}.`,
    };
  const prices = emptyGrid();
  for (let i = 0; i < rows.length; i++) {
    const cells = rows[i];
    if (cells.length !== CLARITIES.length)
      return {
        error: `Row ${COLOURS[i]} has ${cells.length} prices, expected ${CLARITIES.length} (IF to I3).`,
      };
    for (let j = 0; j < cells.length; j++) {
      const raw = cells[j].replace(/[^\d.,-]/g, "");
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 0 || raw === "")
        return {
          error: `"${cells[j]}" in row ${COLOURS[i]} is not a price.`,
        };
      prices[COLOURS[i]][CLARITIES[j]] = n;
    }
  }
  return { prices };
}
