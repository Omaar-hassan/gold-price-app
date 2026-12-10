import { cleanSourceId, refreshMinutes } from "./priceSources.js";
import {
  TEMPLATES,
  TEMPLATE_BY_ID,
  MAX_EXPRESSION_LENGTH,
  evaluateFormula,
  parseFormula,
  vatAmount,
} from "./formula.js";
import { cleanTimes } from "./schedule.js";
import { diamondValue, normalizeDiamonds } from "./diamonds.js";

// Pure pricing helpers. Shared by the server (plan + apply) and the dashboard (live karat table).
// Keep this file free of server-only imports so it can run in the browser and in unit tests.

export const TROY_OUNCE_GRAMS = 31.1034768;

// ---------------------------------------------------------------------------
// Metals and purities
// ---------------------------------------------------------------------------
//
// Every purity the app can price. To support a new one, add ONE line here:
// detection, settings, dashboard cards and pricing all read from this list.
//   key:      id used in settings and the preview ("21", "S925")
//   metal:    which live spot price it uses ("gold" -> XAU, "silver" -> XAG)
//   fraction: share of the pure-metal price per gram. Like 24K gold, fine silver
//             (999) is priced at the full spot price.
//   codes:    (silver) hallmark numbers recognised in titles, tags, SKUs, metafields
export const METALS = {
  gold: { label: "Gold", symbol: "XAU" },
  silver: { label: "Silver", symbol: "XAG" },
};

export const PURITIES = [
  { key: "24", metal: "gold", label: "24k", fraction: 24 / 24 },
  { key: "22", metal: "gold", label: "22k", fraction: 22 / 24 },
  { key: "21", metal: "gold", label: "21k", fraction: 21 / 24 },
  { key: "18", metal: "gold", label: "18k", fraction: 18 / 24 },
  { key: "14", metal: "gold", label: "14k", fraction: 14 / 24 },
  { key: "10", metal: "gold", label: "10k", fraction: 10 / 24 },
  { key: "9", metal: "gold", label: "9k", fraction: 9 / 24 },
  {
    key: "S999",
    metal: "silver",
    label: "Silver 999",
    fraction: 1,
    codes: ["999"],
  },
  {
    key: "S925",
    metal: "silver",
    label: "Silver 925",
    fraction: 0.925,
    codes: ["925"],
    words: ["sterling"],
  },
];

export const PURITY_KEYS = PURITIES.map((p) => p.key);
export const PURITY_BY_KEY = Object.fromEntries(
  PURITIES.map((p) => [p.key, p]),
);
export const purityLabel = (key) =>
  PURITY_BY_KEY[key]?.label || (key ? `${key}k` : "");

// Gold karats only (kept for detection and older code).
export const KARATS = PURITIES.filter((p) => p.metal === "gold").map(
  (p) => p.key,
);
export const SILVER_KEYS = PURITIES.filter((p) => p.metal === "silver").map(
  (p) => p.key,
);
export const ORIGINS = ["local", "imported"];
export const ORIGIN_LABELS = { local: "Local", imported: "Imported" };

export const DEFAULT_SETTINGS = {
  // Where the live metal price comes from (app/lib/priceSources.js). API keys are
  // stored encrypted in the database, never in these settings.
  priceSource: "default",
  // Minutes between price checks for a chosen source ("" = the source's suggestion).
  priceRefreshMin: "",
  // Extra % added on top of the global spot price (local market premium). Can be negative.
  premiumPct: 0,
  // Same for silver.
  silverPremiumPct: 0,
  // The store currency (Shopify's currencyCode) that all amounts below are in. Set by
  // the server on every save, never chosen by the merchant. "" = never saved yet.
  currency: "",
  // Optional manual USD -> store currency rate (the key keeps its original name so
  // saved settings still load). Empty = use the live rate.
  usdEgpOverride: "",
  // Optional manual price per gram for a purity (store currency). Empty = derive from the live spot price.
  karatOverrides: Object.fromEntries(PURITY_KEYS.map((k) => [k, ""])),
  // OLD making charges by purity and origin (Local / Imported). Kept as saved so an
  // older app version still reads them; pricing now uses makingDefault + makingGroups,
  // which are created from these on first load (see normalizeMaking).
  making: Object.fromEntries(
    PURITY_KEYS.map((k) => [k, { local: 0, imported: 0 }]),
  ),
  // Making charge (store currency per gram, by purity) for products in no group, and
  // its discount. discount.type: "pct" (% off the making charge) or "fixed" (amount
  // off per gram). The discount only lowers the making charge, never the metal value.
  makingDefault: {
    rates: Object.fromEntries(PURITY_KEYS.map((k) => [k, 0])),
    discount: { type: "pct", value: 0 },
  },
  // The store's own making-charge groups. A product joins one with a Shopify tag such
  // as "making:imported". A group rate or discount left empty ("") uses Default's.
  // A group's discount REPLACES Default's discount (they never add up).
  // legacyOrigin: only on groups made from the old Local / Imported setup; such a
  // group also matches products whose origin is detected the old way.
  makingGroups: [],
  // Products with no group: "default" (use the Default making charge) or "skip".
  ungrouped: "default",
  // Flat discount taken off each piece (store currency).
  discountPerPiece: 0,
  // Round the final price to the nearest N (store currency). "0.01" = no rounding.
  rounding: "1",
  // Which purities to update.
  includeKarats: [...PURITY_KEYS],
  // OLD: products whose origin can't be detected: "skip" | "local" | "imported".
  // Only read when migrating to makingGroups (it becomes `ungrouped`).
  unknownOrigin: "skip",
  // Changes larger than this % are flagged in the preview.
  warnChangePct: 20,
  // Never write a price below this per piece (store currency). 0 = off.
  minPricePerPiece: 0,
  // Never write a price below the piece's pure metal value (weight x price per gram).
  minMetalValue: true,
  // Automatic updates stop when the live metal price moved more than this % since
  // the previous day (a possible bad price feed). 0 = off.
  maxRateJumpPct: 5,
  // Price formulas: the 5 templates (editable) + the store's own. See app/lib/formula.js.
  formulas: TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    expression: t.expression,
    templateId: t.id,
  })),
  activeFormulaId: "classic",
  // Formulas per product category (Pro). The active formula above is the store's
  // default; a product assigned here uses another formula. Each entry:
  // { formulaId, tag: "formula:coins", collections: [{ id, title }] }. A product joins
  // by the tag (added in Shopify, or by picking products in the app) or by being in
  // one of the collections. A tag beats a collection; a real clash skips the product.
  formulaAssignments: [],
  // Optional costs (shop-wide defaults; a product metafield can override them).
  wastagePct: 0, // % of the metal
  makingPct: 0, // % of the metal value
  fixedFee: 0, // store currency per piece
  profitPct: 0, // %
  // VAT is added after the formula. basis: "total" (whole price) or "workmanship".
  vat: { enabled: false, pct: 14, basis: "total" },
  // Diamond price table (see app/lib/diamonds.js). Products give their diamonds in
  // metafields diamond_carat, diamond_count, diamond_colour, diamond_clarity; the
  // value feeds the formula's stone_cost building block.
  diamonds: { enabled: false, currency: "USD", bands: [] },
  // Automatic price updates at these "HH:MM" times (store time zone). Changes over
  // warnChangePct are never applied automatically: they wait for the merchant.
  auto: { enabled: false, times: ["10:00"] },
};

export const MAX_CUSTOM_FORMULAS = 20;

function normalizeFormulas(input) {
  const saved = Array.isArray(input) ? input : [];
  const byId = new Map(
    saved.filter((f) => f && typeof f.id === "string").map((f) => [f.id, f]),
  );
  const clip = (text, max) => String(text ?? "").slice(0, max);
  // Built-in templates always exist; a store's edit replaces the expression only.
  const builtIn = TEMPLATES.map((t) => {
    const mine = byId.get(t.id);
    const expression = mine?.expression
      ? clip(mine.expression, MAX_EXPRESSION_LENGTH)
      : t.expression;
    return { id: t.id, name: t.name, expression, templateId: t.id };
  });
  const custom = saved
    .filter(
      (f) =>
        f &&
        typeof f.id === "string" &&
        f.id.startsWith("custom-") &&
        !TEMPLATE_BY_ID[f.id],
    )
    .slice(0, MAX_CUSTOM_FORMULAS)
    .map((f) => ({
      id: clip(f.id, 40),
      name: clip(f.name, 60).trim() || "My formula",
      expression: clip(f.expression, MAX_EXPRESSION_LENGTH),
    }));
  return [...builtIn, ...custom];
}

export function toNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === "") return fallback;
  const n =
    typeof value === "number"
      ? value
      : parseFloat(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

/** Merge saved/posted settings over the defaults and coerce types. */
export function normalizeSettings(input = {}) {
  const s = { ...DEFAULT_SETTINGS, ...input };
  const making = {};
  const karatOverrides = {};
  for (const k of PURITY_KEYS) {
    const m = (input.making && input.making[k]) || {};
    making[k] = {
      local: Math.max(0, toNumber(m.local, 0)),
      imported: Math.max(0, toNumber(m.imported, 0)),
    };
    const o = input.karatOverrides ? input.karatOverrides[k] : "";
    karatOverrides[k] =
      o === "" || o === null || o === undefined
        ? ""
        : String(Math.max(0, toNumber(o, 0)));
  }
  const includeKarats = Array.isArray(input.includeKarats)
    ? input.includeKarats.map(String).filter((k) => PURITY_KEYS.includes(k))
    : DEFAULT_SETTINGS.includeKarats;
  const usd = input.usdEgpOverride;
  const priceSource = cleanSourceId(input.priceSource);
  return {
    priceSource,
    priceRefreshMin:
      priceSource === "default" ||
      input.priceRefreshMin === "" ||
      input.priceRefreshMin == null
        ? ""
        : refreshMinutes(priceSource, input.priceRefreshMin),
    currency: /^[A-Z]{3}$/.test(String(input.currency || ""))
      ? String(input.currency)
      : "",
    premiumPct: toNumber(s.premiumPct, 0),
    silverPremiumPct: toNumber(s.silverPremiumPct, 0),
    usdEgpOverride:
      usd === "" || usd === null || usd === undefined
        ? ""
        : String(Math.max(0, toNumber(usd, 0)) || ""),
    karatOverrides,
    making,
    ...normalizeMaking(input, making),
    discountPerPiece: Math.max(0, toNumber(s.discountPerPiece, 0)),
    rounding: ["0.01", "1", "5", "10", "50", "100"].includes(String(s.rounding))
      ? String(s.rounding)
      : "1",
    includeKarats,
    unknownOrigin: ["skip", "local", "imported"].includes(s.unknownOrigin)
      ? s.unknownOrigin
      : "skip",
    warnChangePct: Math.max(0, toNumber(s.warnChangePct, 20)),
    minPricePerPiece: Math.max(0, toNumber(s.minPricePerPiece, 0)),
    minMetalValue: s.minMetalValue !== false,
    maxRateJumpPct: Math.max(0, Math.min(100, toNumber(s.maxRateJumpPct, 5))),
    ...(() => {
      const formulas = normalizeFormulas(input.formulas);
      const active = formulas.some((f) => f.id === input.activeFormulaId)
        ? input.activeFormulaId
        : "classic";
      return {
        formulas,
        activeFormulaId: active,
        formulaAssignments: normalizeFormulaAssignments(
          input.formulaAssignments,
          formulas,
        ),
      };
    })(),
    wastagePct: Math.max(0, toNumber(s.wastagePct, 0)),
    makingPct: Math.max(0, toNumber(s.makingPct, 0)),
    fixedFee: Math.max(0, toNumber(s.fixedFee, 0)),
    profitPct: toNumber(s.profitPct, 0),
    vat: {
      enabled: Boolean(input.vat?.enabled),
      pct: Math.max(0, Math.min(100, toNumber(input.vat?.pct, 14))),
      basis: input.vat?.basis === "workmanship" ? "workmanship" : "total",
    },
    diamonds: normalizeDiamonds(input.diamonds),
    auto: {
      enabled: Boolean(input.auto?.enabled),
      times: input.auto?.times
        ? cleanTimes(input.auto.times)
        : DEFAULT_SETTINGS.auto.times,
    },
  };
}

// ---------------------------------------------------------------------------
// Formulas per product category
// ---------------------------------------------------------------------------

export const FORMULA_TAG_PREFIX = "formula:";
// Tag that keeps a product on the store's default formula on purpose (it beats a
// collection assignment).
export const DEFAULT_FORMULA_TAG = "formula:default";
export const MAX_ASSIGNED_COLLECTIONS = 20;

/** "Gold Coins" -> "formula:gold-coins". Accepts "formula:x" or "x". */
export function formulaTag(text) {
  const raw = String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^formula\s*:\s*/, "");
  const slug = raw
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug ? `${FORMULA_TAG_PREFIX}${slug}` : "";
}

const COLLECTION_GID = /^gid:\/\/shopify\/Collection\/\d+$/;

/**
 * Clean saved assignments: known formulas only, one entry per formula, every tag
 * used once, and every collection given to one formula only (the first keeps it),
 * so the settings themselves can never hold a clash.
 */
export function normalizeFormulaAssignments(input, formulas) {
  if (!Array.isArray(input)) return [];
  const byId = new Map(formulas.map((f) => [f.id, f]));
  const seenFormulas = new Set();
  const seenTags = new Set([DEFAULT_FORMULA_TAG]);
  const seenCollections = new Set();
  const out = [];
  for (const a of input) {
    if (!a || typeof a !== "object") continue;
    const formula = byId.get(String(a.formulaId ?? ""));
    if (!formula || seenFormulas.has(formula.id)) continue;
    const tag = formulaTag(a.tag || formula.name);
    if (!tag || seenTags.has(tag)) continue;
    const collections = [];
    for (const c of Array.isArray(a.collections) ? a.collections : []) {
      const id = String(c?.id ?? "");
      if (!COLLECTION_GID.test(id) || seenCollections.has(id)) continue;
      if (collections.length >= MAX_ASSIGNED_COLLECTIONS) break;
      seenCollections.add(id);
      collections.push({
        id,
        title: String(c.title ?? "").slice(0, 120) || "Collection",
      });
    }
    seenFormulas.add(formula.id);
    seenTags.add(tag);
    out.push({ formulaId: formula.id, tag, collections });
  }
  return out;
}

/** Every collection id used by an assignment (their products must be loaded). */
export function assignedCollectionIds(settings) {
  return (settings.formulaAssignments || []).flatMap((a) =>
    a.collections.map((c) => c.id),
  );
}

/**
 * Which formula prices a product. Returns { formula, matchedBy, conflict }:
 * matchedBy "tag", "collection" or null (store default); conflict is a readable
 * reason when the product matches two formulas the same way (it is then skipped).
 * 1. Formula tags (formula:default counts as one). One match wins over collections.
 * 2. Collections. One formula wins.
 * 3. The store's active formula.
 */
export function formulaFor(product, settings) {
  const fallback = activeFormula(settings);
  const assignments = settings.formulaAssignments || [];
  const byId = new Map(settings.formulas.map((f) => [f.id, f]));
  const pick = (list) => [...new Set(list)].map((id) => byId.get(id));
  const names = (list) =>
    list
      .map((f) => `"${f.name}"`)
      .join(" and ")
      .replace(/ and (?=.* and )/g, ", ");

  const tags = new Set(
    (product.tags || []).map((t) => String(t).trim().toLowerCase()),
  );
  const tagIds = assignments
    .filter((a) => tags.has(a.tag))
    .map((a) => a.formulaId);
  if (tags.has(DEFAULT_FORMULA_TAG)) tagIds.push(fallback.id);
  const byTag = pick(tagIds);
  if (byTag.length === 1)
    return { formula: byTag[0], matchedBy: "tag", conflict: null };
  if (byTag.length > 1)
    return {
      formula: null,
      matchedBy: "tag",
      conflict: `Tagged for ${byTag.length} formulas: ${names(byTag)}`,
    };

  const inCollections = new Set(product.collectionIds || []);
  const colIds = assignments
    .filter((a) => a.collections.some((c) => inCollections.has(c.id)))
    .map((a) => a.formulaId);
  const byCollection = pick(colIds);
  if (byCollection.length === 1)
    return {
      formula: byCollection[0],
      matchedBy: "collection",
      conflict: null,
    };
  if (byCollection.length > 1)
    return {
      formula: null,
      matchedBy: "collection",
      conflict: `In collections of ${byCollection.length} formulas: ${names(byCollection)}`,
    };

  return { formula: fallback, matchedBy: null, conflict: null };
}

/**
 * Products per formula, for the Pricing page: { counts: { [formulaId]: n },
 * conflicts: n, total: n }. The default formula counts the products that use it.
 */
export function formulaCounts(products, settings) {
  const counts = {};
  let conflicts = 0;
  for (const product of products) {
    const r = formulaFor(product, settings);
    if (r.conflict) conflicts++;
    else counts[r.formula.id] = (counts[r.formula.id] || 0) + 1;
  }
  return { counts, conflicts, total: products.length };
}

// ---------------------------------------------------------------------------
// Making-charge groups
// ---------------------------------------------------------------------------

export const MAX_MAKING_GROUPS = 30;
export const MAKING_TAG_PREFIX = "making:";
// Tag that puts a product on the Default making charge on purpose (it beats old
// origin detection, e.g. a title that says "Italian").
export const DEFAULT_MAKING_TAG = "making:default";

/** "Italian Handmade" -> "making:italian-handmade". Accepts "making:x" or "x". */
export function makingTag(text) {
  const raw = String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/^making\s*:\s*/, "");
  const slug = raw
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug ? `${MAKING_TAG_PREFIX}${slug}` : "";
}

function cleanDiscount(d, allowEmpty) {
  const type = d?.type === "fixed" ? "fixed" : "pct";
  const v = d?.value;
  if (allowEmpty && (v === "" || v === null || v === undefined))
    return { type, value: "" };
  let value = Math.max(0, toNumber(v, 0));
  if (type === "pct") value = Math.min(100, value);
  return { type, value };
}

function cleanRates(rates, allowEmpty) {
  const out = {};
  for (const k of PURITY_KEYS) {
    const v = rates?.[k];
    out[k] =
      allowEmpty && (v === "" || v === null || v === undefined)
        ? ""
        : Math.max(0, toNumber(v, 0));
  }
  return out;
}

export const MAX_WEIGHT_TIERS = 20;

/**
 * Weight tiers of a group (for bars, coins...): [{ from, rate }] where `from` is the
 * weight in grams the tier starts at and `rate` the making charge per gram from that
 * weight up. Sorted by weight; rows with no weight or a repeated weight are dropped.
 */
export function cleanTiers(tiers) {
  if (!Array.isArray(tiers)) return [];
  const byFrom = new Map();
  for (const t of tiers) {
    if (!t || typeof t !== "object") continue;
    if (t.from === "" || t.from === null || t.from === undefined) continue;
    const from = Math.round(Math.max(0, toNumber(t.from, -1)) * 1000) / 1000;
    if (!(toNumber(t.from, -1) >= 0) || byFrom.has(from)) continue;
    byFrom.set(from, { from, rate: Math.max(0, toNumber(t.rate, 0)) });
    if (byFrom.size >= MAX_WEIGHT_TIERS) break;
  }
  return [...byFrom.values()].sort((a, b) => a.from - b.from);
}

/**
 * The tier for a weight: the heaviest tier whose `from` is at or below the weight.
 * A piece lighter than the first tier uses the first tier (the dearest one), so it is
 * never priced cheaper by accident. Returns null when there are no tiers.
 */
export function tierFor(tiers, weight) {
  if (!tiers?.length) return null;
  const w = toNumber(weight, 0);
  let hit = tiers[0];
  for (const t of tiers) if (t.from <= w + 1e-9) hit = t;
  return hit;
}

/**
 * makingDefault, makingGroups and ungrouped from saved settings.
 * Settings saved before groups existed have only `making` (Local / Imported per
 * purity) and `unknownOrigin`. They are turned into a "Local" and an "Imported" group
 * with the same numbers, which also keep matching products by the old origin
 * detection, so every product keeps its group and its price without new tags.
 * legacyMaking: the normalized old `making`.
 */
export function normalizeMaking(input, legacyMaking) {
  if (!Array.isArray(input.makingGroups)) {
    if (!input.making) {
      // A store that never saved settings: no groups yet.
      return {
        makingDefault: {
          rates: cleanRates(input.makingDefault?.rates, false),
          discount: cleanDiscount(input.makingDefault?.discount, false),
        },
        makingGroups: [],
        ungrouped: input.ungrouped === "skip" ? "skip" : "default",
      };
    }
    const pick = (origin) =>
      Object.fromEntries(PURITY_KEYS.map((k) => [k, legacyMaking[k][origin]]));
    const unknown = ["local", "imported"].includes(input.unknownOrigin)
      ? input.unknownOrigin
      : "skip";
    return {
      makingDefault: {
        rates: pick(unknown === "imported" ? "imported" : "local"),
        discount: { type: "pct", value: 0 },
      },
      makingGroups: ["local", "imported"].map((origin) => ({
        id: origin,
        name: ORIGIN_LABELS[origin],
        tag: `${MAKING_TAG_PREFIX}${origin}`,
        rates: pick(origin),
        discount: { type: "pct", value: "" },
        legacyOrigin: origin,
      })),
      ungrouped: unknown === "skip" ? "skip" : "default",
    };
  }

  const seenIds = new Set();
  const seenTags = new Set([DEFAULT_MAKING_TAG]);
  const makingGroups = [];
  for (const g of input.makingGroups) {
    if (!g || typeof g !== "object") continue;
    if (makingGroups.length >= MAX_MAKING_GROUPS) break;
    const name = String(g.name ?? "")
      .trim()
      .slice(0, 60);
    const tag = makingTag(g.tag || name);
    if (!name || !tag || seenTags.has(tag)) continue;
    let id =
      String(g.id ?? "").slice(0, 40) || tag.slice(MAKING_TAG_PREFIX.length);
    while (seenIds.has(id)) id = `${id}-2`;
    seenIds.add(id);
    seenTags.add(tag);
    const group = {
      id,
      name,
      tag,
      rates: cleanRates(g.rates, true),
      discount: cleanDiscount(g.discount, true),
    };
    if (ORIGINS.includes(g.legacyOrigin)) group.legacyOrigin = g.legacyOrigin;
    const tiers = cleanTiers(g.tiers);
    if (g.tiered && tiers.length) {
      group.tiered = true;
      group.tiers = tiers;
    } else if (tiers.length) {
      // Keep typed tiers while the switch is off, so turning it back on restores them.
      group.tiers = tiers;
    }
    makingGroups.push(group);
  }
  return {
    makingDefault: {
      rates: cleanRates(input.makingDefault?.rates, false),
      discount: cleanDiscount(input.makingDefault?.discount, false),
    },
    makingGroups,
    ungrouped: input.ungrouped === "skip" ? "skip" : "default",
  };
}

/**
 * Which making-charge group a product is in. Returns { group, matchedBy } where group
 * is null for Default and matchedBy is "tag", "origin" (old detection, migrated
 * groups only) or null (no group found).
 * 1. A tag making:<x> of one of the groups (first group in the list wins).
 * 2. The tag making:default -> Default.
 * 3. Old origin detection, for groups made from Local / Imported.
 */
export function makingGroupFor(product, origin, settings) {
  const tags = (product.tags || []).map((t) => String(t).trim().toLowerCase());
  const groups = settings.makingGroups || [];
  const byTag = groups.find((g) => tags.includes(g.tag));
  if (byTag) return { group: byTag, matchedBy: "tag" };
  if (tags.includes(DEFAULT_MAKING_TAG))
    return { group: null, matchedBy: "tag" };
  if (origin) {
    const byOrigin = groups.find((g) => g.legacyOrigin === origin);
    if (byOrigin) return { group: byOrigin, matchedBy: "origin" };
  }
  return { group: null, matchedBy: null };
}

/**
 * The making charge per gram for one piece, after the making discount.
 * Priority: the product's own making_charge metafield (final: no group rate, no
 * discount) > the group's weight tier (when the group is priced by weight) > the
 * group's rate > Default's rate. Discount: the group's own, else Default's (never
 * both). It never takes the making charge below 0.
 * weight: the piece's weight in grams (only used by groups priced by weight tier).
 * Returns { rate, discount: {type, value}, discountPerGram, perGram, fromProduct, tier }.
 */
export function makingCharge(
  settings,
  karat,
  group,
  productOverride = null,
  weight = null,
) {
  if (productOverride !== null && productOverride !== undefined) {
    return {
      rate: productOverride,
      discount: null,
      discountPerGram: 0,
      perGram: productOverride,
      fromProduct: true,
      tier: null,
    };
  }
  const def = settings.makingDefault;
  const tier = group?.tiered ? tierFor(group.tiers, weight) : null;
  const groupRate = group?.rates?.[karat];
  const rate = tier
    ? tier.rate
    : groupRate !== "" && groupRate !== undefined && groupRate !== null
      ? groupRate
      : (def?.rates?.[karat] ?? 0);
  const discount =
    group && group.discount && group.discount.value !== ""
      ? group.discount
      : def?.discount || { type: "pct", value: 0 };
  const value = toNumber(discount.value, 0);
  const cut =
    discount.type === "fixed"
      ? Math.min(value, rate)
      : (rate * Math.min(100, value)) / 100;
  const perGram = Math.max(0, rate - cut);
  return {
    rate,
    discount: value > 0 ? { type: discount.type, value } : null,
    discountPerGram: cut,
    perGram,
    fromProduct: false,
    tier,
  };
}

/**
 * Price per gram in the store currency for every purity.
 * live: { usdPerOunce, silverUsdPerOunce, usdRate } from the price service (may be null if offline).
 * Returns { gram24, gramSilver, byKarat: { "21": { price, livePrice, source } }, usdRate, usdPerOunce, silverUsdPerOunce }.
 * gram24 / gramSilver = price per gram of the pure metal, premium included.
 */
export function karatPrices(live, settings) {
  const usdRate = settings.usdEgpOverride
    ? toNumber(settings.usdEgpOverride)
    : toNumber(live?.usdRate, 0);
  const spot = {
    gold: toNumber(live?.usdPerOunce, 0),
    silver: toNumber(live?.silverUsdPerOunce, 0),
  };
  const premium = {
    gold: 1 + toNumber(settings.premiumPct, 0) / 100,
    silver: 1 + toNumber(settings.silverPremiumPct, 0) / 100,
  };
  const pureGram = {};
  for (const metal of Object.keys(METALS)) {
    pureGram[metal] =
      spot[metal] > 0 && usdRate > 0
        ? (spot[metal] / TROY_OUNCE_GRAMS) * usdRate * premium[metal]
        : 0;
  }

  const byKarat = {};
  for (const p of PURITIES) {
    const livePrice =
      pureGram[p.metal] > 0 ? pureGram[p.metal] * p.fraction : 0;
    const override = settings.karatOverrides?.[p.key];
    if (override !== "" && override !== undefined && toNumber(override) > 0) {
      byKarat[p.key] = {
        price: toNumber(override),
        livePrice,
        source: "manual",
      };
    } else {
      byKarat[p.key] = { price: livePrice, livePrice, source: "live" };
    }
  }
  return {
    gram24: pureGram.gold,
    gramSilver: pureGram.silver,
    byKarat,
    usdRate,
    usdPerOunce: spot.gold,
    silverUsdPerOunce: spot.silver,
  };
}

export function roundPrice(price, rounding) {
  const step = toNumber(rounding, 1);
  if (step <= 0.01) return Math.round(price * 100) / 100;
  return Math.round(price / step) * step;
}

/** Final piece price: gold value + workmanship - discount, then rounded. */
export function computePiecePrice({
  gramPrice,
  weight,
  makingPerGram,
  discount,
  rounding,
}) {
  const raw = gramPrice * weight + makingPerGram * weight - (discount || 0);
  return { raw, price: roundPrice(raw, rounding) };
}

// ---------------------------------------------------------------------------
// Detection helpers
// ---------------------------------------------------------------------------

const KARAT_RE = /(?<!\d)(\d{1,2})\s*(?:k|kt|karat|carat|قيراط)(?![a-z])/i;
const KARAT_PREFIX_RE = /عيار\s*(\d{1,2})(?!\d)/;

/** "21", "21k", "21K", "21 kt", "عيار 21" -> "21". Returns null if not a supported karat. */
export function normalizeKarat(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (/^\d{1,2}$/.test(text)) return KARATS.includes(text) ? text : null;
  const m = text.match(KARAT_RE) || text.match(KARAT_PREFIX_RE);
  if (m && KARATS.includes(m[1])) return m[1];
  return null;
}

export function karatFromText(text) {
  if (!text) return null;
  const m = String(text).match(KARAT_RE) || String(text).match(KARAT_PREFIX_RE);
  return m && KARATS.includes(m[1]) ? m[1] : null;
}

// Silver: a product is silver when its metal metafield, title, tags, type or SKU says
// so ("silver", "sterling", "فضة") or carries a silver-only hallmark such as 925.
// 999 alone is NOT treated as silver, because fine gold is also stamped 999.
const SILVER_WORDS = ["silver", "sterling", "فضة", "فضه", "فضي"];
const GOLD_WORDS = ["gold", "ذهب"];

function codeRegex(code) {
  return new RegExp(`(?<!\\d)${code}(?![\\d])`);
}

/** "925", "S925", "925 silver", "sterling" -> "S925". null if not a known silver purity. */
export function silverPurityFromText(text) {
  if (!text) return null;
  const t = String(text).toLowerCase();
  for (const p of PURITIES) {
    if (p.metal !== "silver") continue;
    if ((p.codes || []).some((c) => codeRegex(c).test(t))) return p.key;
  }
  for (const p of PURITIES) {
    if (p.metal !== "silver") continue;
    if ((p.words || []).some((w) => t.includes(w))) return p.key;
  }
  return null;
}

/** Hallmarks that only silver uses (e.g. 925); 999 is shared with gold. */
function hasSilverOnlyHallmark(text) {
  if (!text) return false;
  const t = String(text).toLowerCase();
  const goldFine = ["999"];
  return PURITIES.some(
    (p) =>
      p.metal === "silver" &&
      (p.codes || []).some(
        (c) => !goldFine.includes(c) && codeRegex(c).test(t),
      ),
  );
}

/** "silver" | "gold" | null, from one piece of text. */
export function metalFromText(text) {
  if (!text) return null;
  const t = String(text).toLowerCase();
  if (SILVER_WORDS.some((w) => t.includes(w))) return "silver";
  if (GOLD_WORDS.some((w) => t.includes(w))) return "gold";
  return null;
}

const LOCAL_WORDS = ["محلي", "مصري", "local", "egyptian", "egypt"];
const IMPORTED_WORDS = [
  "مستورد",
  "imported",
  "import",
  "italian",
  "ايطالي",
  "إيطالي",
  "turkish",
  "تركي",
];

export function originFromText(text) {
  if (!text) return null;
  const t = String(text).toLowerCase();
  if (IMPORTED_WORDS.some((w) => t.includes(w))) return "imported";
  if (LOCAL_WORDS.some((w) => t.includes(w))) return "local";
  return null;
}

// A number followed by an explicit gram unit: "5g", "5.5 gm", "5 grams", "5 جرام", "5 جم".
const GRAM_RE = /(\d+(?:[.,]\d+)?)\s*(?:grams?|gms?|gr|g|جرام|جم)(?![a-z؀-ۿ])/i;

/** Weight in grams only when the text has an explicit unit. Used for titles. */
export function weightWithUnit(text) {
  if (!text) return null;
  const m = String(text).match(GRAM_RE);
  if (!m) return null;
  const n = toNumber(m[1].replace(",", "."), 0);
  return n > 0 ? n : null;
}

/**
 * Weight from a SKU like "GLD-21K-LOC-5.5": explicit unit first, otherwise the LAST
 * number in the SKU, ignoring numbers that are karats (followed by K / KT).
 */
export function weightFromSku(sku) {
  if (!sku) return null;
  const withUnit = weightWithUnit(sku);
  if (withUnit) return withUnit;
  const parts = String(sku)
    .split(/[^0-9a-z.,]+/i)
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (/^\d+(?:[.,]\d+)?$/.test(part)) {
      // Zero-padded numbers ("001", "07") are item codes, not weights.
      if (/^0\d/.test(part)) return null;
      const n = toNumber(part.replace(",", "."), 0);
      if (n > 0 && n < 1000) return n;
      return null;
    }
  }
  return null;
}

/** Metafield value -> grams. Accepts "5.5", "5.5g" or Shopify weight JSON {"value":5.5,"unit":"GRAMS"}. */
export function weightFromMetafield(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text);
      return toGrams(toNumber(obj.value, 0), obj.unit);
    } catch {
      return null;
    }
  }
  const n = toNumber(text.replace(/[^\d.,]/g, "").replace(",", "."), 0);
  return n > 0 ? n : null;
}

export function toGrams(value, unit) {
  const v = toNumber(value, 0);
  if (!(v > 0)) return null;
  switch (String(unit || "GRAMS").toUpperCase()) {
    case "KILOGRAMS":
    case "KG":
      return v * 1000;
    case "POUNDS":
    case "LB":
      return v * 453.59237;
    case "OUNCES":
    case "OZ":
      return v * 28.349523125;
    default:
      return v;
  }
}

const KARAT_KEYS = ["karat", "carat", "purity", "fineness", "عيار"];
const METAL_KEYS = ["metal", "material", "metal_type", "المعدن"];
const ORIGIN_KEYS = ["origin", "المنشأ"];
const WEIGHT_KEYS = [
  "metal_weight",
  "metalweight",
  "gold_weight",
  "goldweight",
  "weight_grams",
  "weight_g",
];
const MAKING_KEYS = ["making_charge", "makingcharge", "workmanship", "مصنعية"];
// Optional per-product costs (metafield keys, any namespace).
const EXTRA_KEYS = {
  wastage_pct: ["wastage_pct", "wastage", "هالك"],
  making_pct: ["making_pct", "making_percent"],
  stone_cost: [
    "stone_cost",
    "stones_cost",
    "diamond_cost",
    "gem_cost",
    "stones",
  ],
  fixed_fee: ["fixed_fee", "fee"],
  profit_pct: ["profit_pct", "profit_margin", "margin"],
};

// Diamonds on a piece (see app/lib/diamonds.js).
const DIAMOND_KEYS = {
  carat: ["diamond_carat", "diamond_carats", "diamond_weight", "diamond_ct"],
  count: ["diamond_count", "diamond_stones", "stone_count"],
  colour: ["diamond_colour", "diamond_color"],
  clarity: ["diamond_clarity"],
};

// Values the merchant set with the app's Fix form live in this namespace. They win
// over the same key in any other namespace.
export const FIX_NAMESPACE = "gold_price";

function findMetaHit(metafields, keys) {
  const matches = (metafields || []).filter((m) =>
    keys.includes(String(m.key).toLowerCase()),
  );
  return (
    matches.find((m) => m.namespace === FIX_NAMESPACE) || matches[0] || null
  );
}

function findMeta(metafields, keys) {
  return findMetaHit(metafields, keys)?.value ?? null;
}

// Where a metafield value came from, for the Products screen.
const metaSource = (metafields, keys) =>
  findMetaHit(metafields, keys)?.namespace === FIX_NAMESPACE
    ? "your fix"
    : "metafield";

/**
 * Work out karat, origin, weight and making-charge override for one variant.
 * product: { title, productType, tags[], metafields[{key,value}] }
 * variant: { title, sku, weightGrams, fixWeight? }
 */
export function detectVariant(product, variant) {
  const metafields = product.metafields || [];
  const tags = product.tags || [];

  const texts = [
    product.title,
    ...tags,
    product.productType,
    variant.title,
    variant.sku,
  ];
  const metaMetal = metalFromText(findMeta(metafields, METAL_KEYS));
  const metaPurity = findMeta(metafields, KARAT_KEYS);
  const metal =
    metaMetal ||
    (silverPurityFromText(metaPurity) && !normalizeKarat(metaPurity)
      ? "silver"
      : null) ||
    texts.map(metalFromText).find(Boolean) ||
    (texts.some(hasSilverOnlyHallmark) ? "silver" : "gold");

  let karat = null;
  let karatSource = null;
  const tries =
    metal === "silver"
      ? [
          [
            metaSource(metafields, KARAT_KEYS),
            silverPurityFromText(metaPurity),
          ],
          ["title", silverPurityFromText(product.title)],
          ["tags", tags.map(silverPurityFromText).find(Boolean) || null],
          ["product type", silverPurityFromText(product.productType)],
          ["variant title", silverPurityFromText(variant.title)],
          ["SKU", silverPurityFromText(variant.sku)],
        ]
      : [
          [metaSource(metafields, KARAT_KEYS), normalizeKarat(metaPurity)],
          ["title", karatFromText(product.title)],
          ["tags", tags.map(karatFromText).find(Boolean) || null],
          ["product type", karatFromText(product.productType)],
          ["SKU", karatFromText(variant.sku)],
        ];
  for (const [src, val] of tries) {
    if (val) {
      karat = val;
      karatSource = src;
      break;
    }
  }

  let origin = null;
  let originSource = null;
  const originTries = [
    [
      metaSource(metafields, ORIGIN_KEYS),
      originFromText(findMeta(metafields, ORIGIN_KEYS)),
    ],
    ["title", originFromText(product.title)],
    ["tags", tags.map(originFromText).find(Boolean) || null],
    ["product type", originFromText(product.productType)],
  ];
  for (const [src, val] of originTries) {
    if (val) {
      origin = val;
      originSource = src;
      break;
    }
  }

  let weight = null;
  let weightSource = null;
  const weightTries = [
    ["your fix", weightFromMetafield(variant.fixWeight)],
    ["metafield", weightFromMetafield(findMeta(metafields, WEIGHT_KEYS))],
    ["variant title", weightWithUnit(variant.title)],
    ["SKU", weightFromSku(variant.sku)],
    ["product title", weightWithUnit(product.title)],
    ["tags", tags.map(weightWithUnit).find(Boolean) || null],
    ["shipping weight", variant.weightGrams > 0 ? variant.weightGrams : null],
  ];
  for (const [src, val] of weightTries) {
    if (val) {
      weight = Math.round(val * 1000) / 1000;
      weightSource = src;
      break;
    }
  }

  const makingRaw = findMeta(metafields, MAKING_KEYS);
  const makingOverride =
    makingRaw !== null && toNumber(makingRaw, -1) >= 0
      ? toNumber(makingRaw)
      : null;

  // null = not set on the product (use the shop default).
  const extras = {};
  for (const [name, keys] of Object.entries(EXTRA_KEYS)) {
    const raw = findMeta(metafields, keys);
    const n =
      raw === null ? NaN : toNumber(String(raw).replace(/[^\d.,-]/g, ""), NaN);
    extras[name] = Number.isFinite(n) ? n : null;
  }

  const diamondsRaw = Object.fromEntries(
    Object.entries(DIAMOND_KEYS).map(([name, keys]) => [
      name,
      findMeta(metafields, keys),
    ]),
  );
  const stones =
    toNumber(String(diamondsRaw.carat ?? "").replace(",", "."), 0) > 0
      ? {
          carat: toNumber(String(diamondsRaw.carat).replace(",", "."), 0),
          count: diamondsRaw.count,
          colour: diamondsRaw.colour,
          clarity: diamondsRaw.clarity,
        }
      : null;

  return {
    metal,
    karat,
    karatSource,
    stones,
    origin,
    originSource,
    weight,
    weightSource,
    makingOverride,
    extras,
  };
}

/** The store's active formula object. */
export function activeFormula(settings) {
  return (
    settings.formulas.find((f) => f.id === settings.activeFormulaId) ||
    settings.formulas[0]
  );
}

/**
 * Price of one piece with the store's formula, then VAT, then rounding.
 * vars: the building blocks (see formula.js). vatAllowed=false switches VAT off.
 */
export function priceWithFormula(parsed, vars, settings, vatAllowed = true) {
  const preVat = evaluateFormula(parsed, vars);
  const vat = vatAllowed ? vatAmount(preVat, vars, settings.vat) : 0;
  const raw = preVat + vat;
  return { preVat, vat, raw, price: roundPrice(raw, settings.rounding) };
}

/**
 * Build the price plan for a list of products.
 * options.taxesIncluded: Shopify's "prices include tax" setting. When it is false Shopify
 * adds tax at checkout, so VAT is NOT added here (it would be charged twice).
 * Returns { rows, skipped, formulaError, vatBlocked } where each row is one variant.
 */
export function buildPlan(products, settings, prices, options = {}) {
  const rows = [];
  const skipped = [];
  const formula = activeFormula(settings);
  let parsed;
  try {
    parsed = parseFormula(formula.expression);
  } catch (error) {
    return {
      rows,
      skipped,
      formulaError: `The formula "${formula.name}" is invalid: ${error.message}`,
    };
  }
  const vatBlocked =
    Boolean(settings.vat?.enabled) && options.taxesIncluded === false;

  // Formulas per product category: a product's collections must be loaded, or a
  // product could silently get the default formula instead of its own.
  const assignments = settings.formulaAssignments || [];
  if (
    assignedCollectionIds(settings).length &&
    products.some((p) => !Array.isArray(p.collectionIds))
  ) {
    return {
      rows,
      skipped,
      formulaError:
        "The products' collections could not be read, so no prices were calculated. Please try again.",
    };
  }
  const parsedById = new Map([[formula.id, parsed]]);
  const parsedFor = (f) => {
    if (!parsedById.has(f.id)) {
      try {
        parsedById.set(f.id, parseFormula(f.expression));
      } catch (error) {
        parsedById.set(f.id, { error: error.message });
      }
    }
    return parsedById.get(f.id);
  };

  for (const product of products) {
    const assigned = assignments.length
      ? formulaFor(product, settings)
      : { formula, matchedBy: null, conflict: null };
    for (const variant of product.variants) {
      const d = detectVariant(product, variant);
      const base = {
        productId: product.id,
        productTitle: product.title,
        variantId: variant.id,
        variantTitle: variant.title,
        sku: variant.sku || "",
        currentPrice: toNumber(variant.price, 0),
        metal: d.metal,
        karat: d.karat,
        karatSource: d.karatSource,
        origin: d.origin,
        originSource: d.originSource,
        weight: d.weight,
        weightSource: d.weightSource,
        formulaId: assigned.formula?.id || null,
        formulaName: assigned.formula?.name || null,
        formulaMatchedBy: assigned.matchedBy,
      };

      if (!d.karat) {
        skipped.push({
          ...base,
          reason:
            d.metal === "silver"
              ? "Silver purity not found"
              : "Karat not found",
        });
        continue;
      }
      if (!settings.includeKarats.includes(d.karat)) continue;
      if (assigned.conflict) {
        skipped.push({
          ...base,
          reason: `${assigned.conflict}. Pick one with Fix.`,
          formulaConflict: true,
        });
        continue;
      }
      const itemParsed = parsedFor(assigned.formula);
      if (itemParsed.error) {
        skipped.push({
          ...base,
          reason: `The formula "${assigned.formula.name}" is invalid: ${itemParsed.error}`,
        });
        continue;
      }

      const { group, matchedBy } = makingGroupFor(product, d.origin, settings);
      base.groupId = group?.id || null;
      base.groupName = group?.name || "Default";
      base.groupMatchedBy = matchedBy;
      if (!matchedBy && settings.ungrouped === "skip") {
        skipped.push({
          ...base,
          groupName: null,
          reason: "No making group found",
        });
        continue;
      }
      const origin = d.origin;
      if (!d.weight) {
        skipped.push({ ...base, reason: "Weight not found" });
        continue;
      }

      const gram = prices.byKarat[d.karat]?.price || 0;
      if (!(gram > 0)) {
        skipped.push({
          ...base,
          reason: `No ${d.metal} price for ${purityLabel(d.karat)}`,
        });
        continue;
      }

      // Diamonds: from the store's price table, unless the product has its own
      // stone_cost metafield (that always wins).
      let diamond = null;
      if (
        settings.diamonds?.enabled &&
        d.stones &&
        (d.extras?.stone_cost === null || d.extras?.stone_cost === undefined)
      ) {
        diamond = diamondValue(settings.diamonds, d.stones, prices.usdRate);
        if (diamond?.error) {
          skipped.push({ ...base, reason: diamond.error });
          continue;
        }
      }

      const mc = makingCharge(
        settings,
        d.karat,
        group,
        d.makingOverride,
        d.weight,
      );
      const makingPerGram = mc.perGram;
      const vars = {
        metal_price: gram,
        weight: d.weight,
        making: makingPerGram,
        making_pct: d.extras?.making_pct ?? settings.makingPct,
        wastage_pct: d.extras?.wastage_pct ?? settings.wastagePct,
        stone_cost: d.extras?.stone_cost ?? diamond?.value ?? 0,
        fixed_fee: d.extras?.fixed_fee ?? settings.fixedFee,
        profit_pct: d.extras?.profit_pct ?? settings.profitPct,
        discount: settings.discountPerPiece,
      };
      let calc;
      try {
        calc = priceWithFormula(itemParsed, vars, settings, !vatBlocked);
      } catch (error) {
        skipped.push({
          ...base,
          reason: `Formula error: ${error.message}`,
        });
        continue;
      }
      const { price } = calc;

      if (!(price > 0)) {
        skipped.push({
          ...base,
          reason: "Calculated price is zero or negative",
        });
        continue;
      }

      // Safety floors: a price below these is never written (wrong weight, a
      // discount that is too big, a formula typo...).
      const amount = (n) =>
        `${settings.currency ? `${settings.currency} ` : ""}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
      if (settings.minPricePerPiece > 0 && price < settings.minPricePerPiece) {
        skipped.push({
          ...base,
          reason: `New price ${amount(price)} is below your minimum price of ${amount(settings.minPricePerPiece)}`,
          belowMinimum: true,
        });
        continue;
      }
      const metalValue = gram * d.weight;
      if (settings.minMetalValue && price < metalValue - 0.005) {
        skipped.push({
          ...base,
          reason: `New price ${amount(price)} is below the metal value of the piece (${amount(metalValue)})`,
          belowMinimum: true,
        });
        continue;
      }

      const changePct =
        base.currentPrice > 0
          ? ((price - base.currentPrice) / base.currentPrice) * 100
          : null;
      const unchanged = Math.abs(price - base.currentPrice) < 0.005;
      rows.push({
        ...base,
        origin,
        gramPrice: gram,
        // Price breakdown: making rate, its discount, the rate charged, and the old
        // per-piece discount (only when the formula uses it).
        makingRate: mc.rate,
        makingDiscount: mc.discount,
        makingDiscountPerGram: mc.discountPerGram,
        makingPerGram,
        makingFromProduct: mc.fromProduct,
        makingTier: mc.tier,
        pieceDiscount: itemParsed.variables.includes("discount")
          ? vars.discount
          : 0,
        stoneCost: vars.stone_cost,
        diamond: diamond
          ? {
              carat: diamond.carat,
              count: diamond.count,
              colour: diamond.colour,
              clarity: diamond.clarity,
              band: diamond.band,
              pricePerCarat: Math.round(diamond.pricePerCarat * 100) / 100,
              typedPerCarat: diamond.typedPerCarat,
              typedCurrency: diamond.typedCurrency,
              value: diamond.value,
            }
          : null,
        preVat: Math.round(calc.preVat * 100) / 100,
        vat: Math.round(calc.vat * 100) / 100,
        newPrice: Math.round(price * 100) / 100,
        changePct,
        unchanged,
        flagged:
          changePct !== null && Math.abs(changePct) > settings.warnChangePct,
      });
    }
  }

  return {
    rows,
    skipped,
    formulaError: null,
    vatBlocked,
    formulaId: formula.id,
  };
}

/**
 * Split changes into ones that are safe to write and ones whose price in Shopify is no
 * longer what we expect (someone edited it by hand, or the variant was deleted).
 * expectedKey: the field holding the price we expect to find in Shopify right now.
 */
export function splitByCurrentPrice(changes, currentPrices, expectedKey) {
  const safe = [];
  const skipped = [];
  for (const c of changes) {
    const current = currentPrices.get(c.variantId);
    if (current === undefined) {
      skipped.push({ ...c, reason: "Variant no longer exists" });
    } else if (Math.abs(current - Number(c[expectedKey])) >= 0.005) {
      skipped.push({
        ...c,
        actualPrice: current,
        reason: "Price was changed in Shopify since",
      });
    } else {
      safe.push(c);
    }
  }
  return { safe, skipped };
}

/**
 * Every variant in the store with its status, for the Products screen:
 * status "ready" (would be priced), "skipped" (with reason) or "excluded" (its purity
 * is switched off in settings). Read-only: it never changes anything.
 * Returns { items, counts: { all, ready, skipped, excluded }, formulaError }.
 */
export function productOverview(products, settings, prices, options = {}) {
  const plan = buildPlan(products, settings, prices, options);
  const ready = new Map(plan.rows.map((r) => [r.variantId, r]));
  const skipped = new Map(plan.skipped.map((r) => [r.variantId, r]));
  const items = [];
  for (const product of products) {
    for (const variant of product.variants) {
      const base = {
        productId: product.id,
        productTitle: product.title,
        productStatus: product.status || null,
        image: product.image || null,
        variantId: variant.id,
        variantTitle: variant.title,
        sku: variant.sku || "",
        currentPrice: toNumber(variant.price, 0),
      };
      const r = ready.get(variant.id);
      const k = skipped.get(variant.id);
      if (r) {
        items.push({ ...base, ...r, status: "ready", reason: null });
      } else if (k) {
        items.push({ ...base, ...k, status: "skipped", newPrice: null });
      } else {
        // Not priced and not skipped: the purity is not included in updates.
        const d = detectVariant(product, variant);
        const g = makingGroupFor(product, d.origin, settings);
        const f = formulaFor(product, settings);
        items.push({
          formulaId: f.formula?.id || null,
          formulaName: f.formula?.name || null,
          formulaMatchedBy: f.matchedBy,
          ...base,
          groupId: g.group?.id || null,
          groupName:
            g.group?.name ||
            (g.matchedBy || settings.ungrouped !== "skip" ? "Default" : null),
          groupMatchedBy: g.matchedBy,
          metal: d.metal,
          karat: d.karat,
          karatSource: d.karatSource,
          origin: d.origin,
          originSource: d.originSource,
          weight: d.weight,
          weightSource: d.weightSource,
          status: plan.formulaError ? "skipped" : "excluded",
          reason: plan.formulaError
            ? plan.formulaError
            : `${purityLabel(d.karat)} is switched off in the dashboard`,
          newPrice: null,
        });
      }
    }
  }
  const counts = { all: items.length, ready: 0, skipped: 0, excluded: 0 };
  for (const i of items) counts[i.status]++;
  return { items, counts, formulaError: plan.formulaError };
}
