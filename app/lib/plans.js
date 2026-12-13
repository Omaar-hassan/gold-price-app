// Jewelry Evaluator's plans. The prices and the free trial live in the Shopify Partner
// Dashboard (Shopify App Pricing): Shopify shows the plan page and charges the
// merchant. This file only says what each plan may do, so the app can limit it.
// To change a limit, change it here.
import { TEMPLATES } from "./formula.js";
import { DEFAULT_SOURCE } from "./priceSources.js";

export const PLANS = {
  free: {
    key: "free",
    name: "Free",
    price: "Free",
    rank: 0,
    variantLimit: 25,
    features: [
      "Up to 25 priced variants",
      "Live gold and silver prices",
      "5 ready-made pricing formulas",
      "Preview, apply and undo",
      "Safety rules",
    ],
  },
  starter: {
    key: "starter",
    name: "Starter",
    price: "$9.99/month",
    rank: 1,
    variantLimit: 2000,
    features: [
      "Up to 2,000 priced variants",
      "Choose from 6 gold price sources",
      "Your own custom formulas",
      "Price history per variant, with restore",
      "Everything in Free",
    ],
  },
  pro: {
    key: "pro",
    name: "Pro",
    price: "$24.99/month",
    rank: 2,
    variantLimit: null,
    features: [
      "Unlimited priced variants",
      "Automatic price updates at set times",
      "A different formula per product category",
      "Copy prices to Odoo",
      "Everything in Starter",
    ],
  },
};

export const PLAN_ORDER = ["free", "starter", "pro"];

// The plan a store is on, from the Partner API's activeSubscription (or null).
// The plan handles set in the Partner Dashboard decide it: a handle containing
// "free" is Free, one containing "starter" is Starter, anything else (Pro, or
// Shopify's private test plan) is Pro. No subscription = Free.
export function planFromSubscription(sub) {
  if (!sub) return "free";
  const handles = (Array.isArray(sub.items) ? sub.items : []).map((i) =>
    String(i?.handle || "").toLowerCase(),
  );
  if (!handles.length) return "pro";
  if (handles.every((h) => h.includes("free"))) return "free";
  if (handles.some((h) => h.includes("starter"))) return "starter";
  return "pro";
}

/** Plain facts about a store's plan, safe to send to the browser. */
export function planInfo(key, extra = {}) {
  const plan = PLANS[key] || PLANS.pro;
  return {
    key: plan.key,
    name: plan.name,
    variantLimit: plan.variantLimit,
    canChooseSource: plan.rank >= 1,
    canCustomFormula: plan.rank >= 1,
    canPriceHistory: plan.rank >= 1,
    canAuto: plan.rank >= 2,
    canAssignFormula: plan.rank >= 2,
    canConnect: plan.rank >= 2,
    ...extra,
  };
}

const TEMPLATE_IDS = new Set(TEMPLATES.map((t) => t.id));
export const isTemplateFormula = (id) => TEMPLATE_IDS.has(String(id));

/**
 * The settings the store's plan allows. After a downgrade the saved choices stay
 * saved (they come back on upgrade), but prices are worked out with the built-in
 * price source and the first ready-made formula.
 */
export function planSettings(settings, plan) {
  if (!plan || !settings) return settings;
  let out = settings;
  if (
    !plan.canChooseSource &&
    settings.priceSource &&
    settings.priceSource !== DEFAULT_SOURCE
  )
    out = { ...out, priceSource: DEFAULT_SOURCE };
  if (!plan.canCustomFormula && !isTemplateFormula(settings.activeFormulaId))
    out = { ...out, activeFormulaId: TEMPLATES[0].id };
  if (!plan.canAssignFormula && settings.formulaAssignments?.length)
    out = { ...out, formulaAssignments: [] };
  return out;
}

/** Why a price update is over the plan's limit, or null. */
export function variantLimitProblem(plan, variantCount) {
  if (!plan?.variantLimit || variantCount <= plan.variantLimit) return null;
  return `Your ${plan.name} plan updates prices for up to ${plan.variantLimit.toLocaleString("en-US")} variants, and this store has ${variantCount.toLocaleString("en-US")} matched variants. Upgrade on the Plan page to update them all.`;
}

export const UPGRADE = {
  auto: "Automatic updates are part of the Pro plan. Upgrade on the Plan page to switch them on.",
  connect:
    "Connecting Odoo is part of the Pro plan. Upgrade on the Plan page to copy prices to Odoo.",
  source:
    "Choosing a gold price source is part of the Starter and Pro plans. Upgrade on the Plan page to use it.",
  formula:
    "Custom formulas are part of the Starter and Pro plans. Upgrade on the Plan page, or pick one of the 5 ready-made formulas.",
  assign:
    "A different formula per product category is part of the Pro plan. Upgrade on the Plan page to assign formulas by tag, collection or product.",
  history:
    "Price history per variant is part of the Starter and Pro plans. Upgrade on the Plan page to see and restore old prices.",
};
