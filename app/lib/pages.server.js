// Server code shared by the app's pages (Dashboard, Metal Rates, Pricing, Price
// Updates, History, Settings): the common loader data and the actions
// save / preview / apply / undo. Each page's route re-exports `pageAction`.
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { getShopLivePrice, rateJumps } from "./goldPrice.server";
import { shopifyConnector } from "./connectors/shopify.server";
import { queueSync } from "./stores.server";
import { getShopPlan } from "./billing.server";
import {
  isTemplateFormula,
  planSettings,
  UPGRADE,
  variantLimitProblem,
} from "./plans";
import {
  claimPreview,
  getRun,
  loadSettings,
  logActivity,
  markUndone,
  recentRuns,
  recordRun,
  savePreview,
  saveSettings,
  splitByCurrentPrice,
} from "./store.server";
import {
  assignedCollectionIds,
  buildPlan,
  karatPrices,
  PURITY_BY_KEY,
  toNumber,
} from "./pricing";

/**
 * What every page needs: the shop facts, saved settings and the live price in the
 * store currency. If Shopify can't be read, the last saved currency is shown (price
 * updates stay blocked until it can).
 */
export async function loadContext(request) {
  const { admin, session } = await authenticate.admin(request);
  const store = shopifyConnector(admin, session.shop);
  const [shopInfo, settings, plan] = await Promise.all([
    store.getStoreInfo(),
    loadSettings(admin, session.shop),
    getShopPlan(admin, session.shop),
  ]);
  const currency = shopInfo.currency || settings.currency || "USD";
  // The plan may not allow every saved choice (after a downgrade).
  const live = await getShopLivePrice(
    session.shop,
    planSettings(settings, plan),
    currency,
  );
  return {
    admin,
    store,
    shopDomain: session.shop,
    shopInfo,
    settings,
    live,
    currency,
    plan,
    // Sent to the browser.
    common: {
      live,
      settings,
      plan,
      taxesIncluded: shopInfo.taxesIncluded,
      shop: {
        currency,
        currencyKnown: Boolean(shopInfo.currency),
        timeZone: shopInfo.timeZone || "UTC",
        name: shopInfo.name || session.shop.replace(".myshopify.com", ""),
      },
    },
  };
}

// Why a preview can't run, or null. Each reason is a clear message instead of
// pricing with a wrong currency or an old exchange rate.
export async function currencyProblem(admin, shop, shopInfo) {
  if (!shopInfo.currency)
    return "We couldn't read your store currency from Shopify, so no prices were calculated. Please try again in a minute.";
  const stored = await loadSettings(admin, shop);
  if (stored.currency && stored.currency !== shopInfo.currency)
    return `Your saved amounts (making charges, fees, manual prices) are in ${stored.currency}, but your store currency is now ${shopInfo.currency}. Check them, then press Save on any settings page to confirm they are in ${shopInfo.currency}.`;
  return null;
}

export function rateProblem(currency, settings, live) {
  if (settings.usdEgpOverride || !live.fx.outdated) return null;
  // Only matters if some purity being updated uses the live price (no manual price).
  const usesLive = settings.includeKarats.some(
    (k) => !(Number(settings.karatOverrides?.[k]) > 0),
  );
  if (!usesLive) return null;
  return live.usdRate
    ? `The USD → ${currency} exchange rate is out of date (last updated ${live.fx.updatedAt ? new Date(live.fx.updatedAt).toUTCString() : "unknown"}), so no prices were calculated. Try again later, or enter a manual exchange rate on the Metal Rates page.`
    : `The USD → ${currency} exchange rate is unavailable (${live.fx.error || "unknown error"}), so no prices were calculated. Try again later, or enter a manual exchange rate on the Metal Rates page.`;
}

/** Who did it, for the activity log. Shopify only gives the staff member's ID. */
export function actorOf(sessionToken) {
  const id = sessionToken?.sub;
  return id ? `Staff member ${id}` : "Staff";
}

const SETTING_LABELS = {
  premiumPct: "gold premium",
  silverPremiumPct: "silver premium",
  usdEgpOverride: "manual exchange rate",
  karatOverrides: "manual prices per gram",
  makingDefault: "default making charge",
  makingGroups: "making charge groups",
  ungrouped: "products with no making group",
  discountPerPiece: "discount",
  rounding: "rounding",
  includeKarats: "karats to update",
  warnChangePct: "big change warning",
  maxRateJumpPct: "price jump pause",
  minPricePerPiece: "minimum price",
  minMetalValue: "metal value minimum",
  formulas: "formulas",
  activeFormulaId: "active formula",
  formulaAssignments: "formulas per product category",
  wastagePct: "wastage",
  makingPct: "making %",
  fixedFee: "fixed fee",
  profitPct: "profit",
  vat: "VAT",
  diamonds: "diamond prices",
  auto: "automatic updates",
  priceSource: "gold price source",
  priceRefreshMin: "price check interval",
};

function changedSettings(before, after) {
  return Object.keys(SETTING_LABELS)
    .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
    .map((k) => SETTING_LABELS[k]);
}

/**
 * The action every page posts to (JSON body with `intent`):
 * - save:    { settings: patch } merged onto the saved settings (each page sends
 *            only the fields it edits, so pages never overwrite each other).
 * - preview: optional { settings: patch } saved first, then the price plan.
 * - apply:   { previewId, variantIds } from a saved preview (never browser prices).
 * - undo:    { runId } restores a run, skipping prices edited by hand since.
 */
export async function pageAction({ request }) {
  const { admin, session, sessionToken } = await authenticate.admin(request);
  const shop = session.shop;
  const store = shopifyConnector(admin, shop);
  const actor = actorOf(sessionToken);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, { status: 400 });
  }

  const shopPlan = await getShopPlan(admin, shop);
  // Choices the store's plan doesn't include can't be newly switched on. A choice
  // saved before a downgrade may stay saved (the plan rules ignore it), so the
  // rest of the page can still be saved.
  const planBlocked = async () => {
    const patch = body.settings;
    if (!patch) return null;
    const turnsOnAuto = !shopPlan.canAuto && patch.auto?.enabled === true;
    const picksCustom =
      !shopPlan.canCustomFormula &&
      patch.activeFormulaId !== undefined &&
      !isTemplateFormula(patch.activeFormulaId);
    const assigns =
      !shopPlan.canAssignFormula && patch.formulaAssignments !== undefined;
    if (!turnsOnAuto && !picksCustom && !assigns) return null;
    const stored = await loadSettings(admin, shop);
    if (turnsOnAuto && !stored.auto?.enabled) return UPGRADE.auto;
    if (picksCustom && patch.activeFormulaId !== stored.activeFormulaId)
      return UPGRADE.formula;
    // Saving the page unchanged, or removing assignments, is fine; adding or
    // changing one is not.
    if (assigns) {
      const kept = new Set(
        (stored.formulaAssignments || []).map((a) => JSON.stringify(a)),
      );
      const adds = (patch.formulaAssignments || []).some(
        (a) => !kept.has(JSON.stringify(a)),
      );
      if (adds) return UPGRADE.assign;
    }
    return null;
  };

  const savePatch = async (shopInfo) => {
    const stored = await loadSettings(admin, shop);
    const saved = await saveSettings(
      admin,
      shop,
      { ...stored, ...(body.settings || {}) },
      shopInfo.currency,
    );
    const changed = changedSettings(stored, saved);
    if (changed.length)
      await logActivity(
        shop,
        actor,
        "settings",
        `Changed ${changed.join(", ")}.`,
      );
    return saved;
  };

  try {
    const blockedByPlan = await planBlocked();
    if (blockedByPlan)
      return json(
        { intent: body.intent, error: blockedByPlan },
        { status: 402 },
      );

    if (body.intent === "save") {
      const shopInfo = await store.getStoreInfo();
      const settings = await savePatch(shopInfo);
      return json({ intent: "save", ok: true, settings });
    }

    if (body.intent === "preview") {
      const shopInfo = await store.getStoreInfo();
      const blocked = await currencyProblem(admin, shop, shopInfo);
      if (blocked)
        return json({ intent: "preview", error: blocked }, { status: 409 });
      const settings = planSettings(
        body.settings
          ? await savePatch(shopInfo)
          : await loadSettings(admin, shop),
        shopPlan,
      );
      const live = await getShopLivePrice(shop, settings, shopInfo.currency);
      const rateBlocked = rateProblem(shopInfo.currency, settings, live);
      if (rateBlocked)
        return json({ intent: "preview", error: rateBlocked }, { status: 503 });
      const prices = karatPrices(live, settings);
      const anyPrice = Object.values(prices.byKarat).some((p) => p.price > 0);
      if (!anyPrice) {
        return json(
          {
            intent: "preview",
            error:
              "The live gold price is unavailable right now. Try again in a minute, or enter manual prices per gram on the Metal Rates page.",
          },
          { status: 503 },
        );
      }
      const products = await store.listProducts({
        collectionIds: assignedCollectionIds(settings),
      });
      const { taxesIncluded } = shopInfo;
      const images = Object.fromEntries(products.map((p) => [p.id, p.image]));
      const plan = buildPlan(products, settings, prices, { taxesIncluded });
      if (plan.formulaError) {
        return json(
          { intent: "preview", error: plan.formulaError },
          { status: 400 },
        );
      }
      const snapshot = {
        gram24: prices.gram24,
        usdPerOunce: prices.usdPerOunce,
        usdEgp: prices.usdRate,
        currency: shopInfo.currency,
        byKarat: prices.byKarat,
        at: new Date().toISOString(),
      };
      const previewId = await savePreview(shop, snapshot, plan.rows);
      return json({
        intent: "preview",
        ok: true,
        previewId,
        productCount: products.length,
        rows: plan.rows.map((r) => ({
          ...r,
          image: images[r.productId] || null,
        })),
        skipped: plan.skipped,
        vatBlocked: plan.vatBlocked,
        warnChangePct: settings.warnChangePct,
        // Free plan: shown as a warning, and Apply is refused.
        planProblem: variantLimitProblem(shopPlan, plan.rows.length),
        // Shown as a warning: automatic updates would stop for this.
        rateJumps: await rateJumps(
          live,
          [
            ...new Set(
              plan.rows
                .filter(
                  (r) =>
                    !r.unchanged &&
                    !(Number(settings.karatOverrides?.[r.karat]) > 0),
                )
                .map((r) => PURITY_BY_KEY[r.karat]?.metal || "gold"),
            ),
          ],
          settings.maxRateJumpPct,
        ),
        maxRateJumpPct: settings.maxRateJumpPct,
        snapshot,
      });
    }

    if (body.intent === "apply") {
      // Prices come from the preview saved on the server, never from the browser.
      const wanted = new Set((body.variantIds || []).map(String));
      if (!wanted.size)
        return json(
          { intent: "apply", error: "Nothing selected to update." },
          { status: 400 },
        );
      const claim = await claimPreview(shop, String(body.previewId || ""));
      if (claim.error)
        return json({ intent: "apply", error: claim.error }, { status: 409 });
      const { preview } = claim;
      const overLimit = variantLimitProblem(shopPlan, preview.rows.length);
      if (overLimit)
        return json({ intent: "apply", error: overLimit }, { status: 402 });
      const changes = preview.rows.filter(
        (r) => wanted.has(r.variantId) && toNumber(r.newPrice, 0) > 0,
      );
      // Skip variants whose price was edited in Shopify after the preview.
      const current = await store.getPrices(changes.map((c) => c.variantId));
      const { safe, skipped } = splitByCurrentPrice(
        changes,
        current,
        "currentPrice",
      );

      const result = safe.length
        ? await store.setPrices(safe)
        : { updated: [], errors: [] };
      if (result.updated.length || result.errors.length) {
        await logActivity(
          shop,
          actor,
          "apply",
          `Applied ${result.updated.length} new price${result.updated.length === 1 ? "" : "s"}` +
            (result.errors.length ? `, ${result.errors.length} failed` : "") +
            (skipped.length
              ? `, ${skipped.length} skipped (changed in Shopify)`
              : "") +
            ".",
        );
        await recordRun(shop, {
          kind: "apply",
          gram24: preview.gram24,
          usdPerOunce: preview.usdPerOunce,
          usdEgp: preview.usdEgp,
          ...result,
        });
      }
      if (result.updated.length && shopPlan.canConnect)
        queueSync(shop, store, actor);
      return json({
        intent: "apply",
        ok: true,
        updatedCount: result.updated.length,
        errors: result.errors,
        skipped,
        runs: await recentRuns(shop, 50),
      });
    }

    if (body.intent === "undo") {
      const run = await getRun(shop, Number(body.runId));
      if (!run || run.undone || !["apply", "auto"].includes(run.kind)) {
        return json(
          { intent: "undo", error: "This run can't be undone." },
          { status: 400 },
        );
      }
      const original = JSON.parse(run.changes || "[]");
      const changes = original
        .filter((c) => toNumber(c.oldPrice, 0) > 0)
        .map((c) => ({ ...c, currentPrice: c.newPrice, newPrice: c.oldPrice }));
      // Only restore prices that are still what this run set. A price edited by hand
      // afterwards is left alone and reported.
      const current = await store.getPrices(changes.map((c) => c.variantId));
      const { safe, skipped } = splitByCurrentPrice(
        changes,
        current,
        "currentPrice",
      );
      const result = safe.length
        ? await store.setPrices(safe)
        : { updated: [], errors: [] };
      if (result.updated.length || result.errors.length) {
        await recordRun(shop, { kind: "undo", ...result });
        await logActivity(
          shop,
          actor,
          "undo",
          `Undid update #${run.id}: restored ${result.updated.length} price${result.updated.length === 1 ? "" : "s"}` +
            (skipped.length
              ? `, ${skipped.length} left alone (edited by hand)`
              : "") +
            ".",
        );
      }
      if (!result.errors.length) await markUndone(run.id);
      if (result.updated.length && shopPlan.canConnect)
        queueSync(shop, store, actor);
      return json({
        intent: "undo",
        ok: true,
        updatedCount: result.updated.length,
        errors: result.errors,
        skipped,
        runs: await recentRuns(shop, 50),
      });
    }

    return json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("[gold-price] action failed:", error);
    return json(
      { intent: body.intent, error: "Something went wrong: " + error.message },
      { status: 500 },
    );
  }
}
