// Which plan a store is on, read from Shopify App Pricing through the Partner API.
// Shopify hosts the plan page and the charges, so this file never creates a charge.
//
// Server settings (Render → Environment):
//   SHOPIFY_PARTNER_ORG_ID            the number in your Partner Dashboard URL
//   SHOPIFY_PARTNER_API_ACCESS_TOKEN  Partner Dashboard → Settings → Partner API clients
//   SHOPIFY_APP_GID                   gid://shopify/App/<app id>
//   BILLING_EXEMPT_SHOPS              optional, comma-separated myshopify domains that
//                                     always get Pro (for example your own store)
//
// Until the first three are set, every store gets Pro, so nothing changes for
// stores that already use the app. If the Partner API can't be reached, the last
// known plan is used (or Pro): a paying merchant is never locked out by a blip.
import { planFromSubscription, planInfo } from "./plans.js";

const PARTNER_API_VERSION = "2026-07";
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map(); // shop -> { at, info }
const shopIds = new Map(); // shop -> gid://shopify/Shop/…

export function billingConfigured() {
  return Boolean(
    process.env.SHOPIFY_PARTNER_ORG_ID &&
      process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN &&
      process.env.SHOPIFY_APP_GID,
  );
}

function exempt(shop) {
  return String(process.env.BILLING_EXEMPT_SHOPS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(String(shop).toLowerCase());
}

/** Shopify's page where the merchant picks or changes a plan. */
export function planSelectionUrl(shop) {
  const store = String(shop).replace(/\.myshopify\.com$/, "");
  const handle = process.env.SHOPIFY_APP_HANDLE || "gold-price-editor-8";
  return `https://admin.shopify.com/store/${store}/charges/${handle}/pricing_plans`;
}

async function shopGid(admin, shop) {
  if (shopIds.has(shop)) return shopIds.get(shop);
  const res = await admin.graphql(`{ shop { id } }`);
  const body = await res.json();
  const id = body?.data?.shop?.id;
  if (!id) throw new Error("Could not read the shop id from Shopify.");
  shopIds.set(shop, id);
  return id;
}

const QUERY = `query ($appId: ID!, $shopId: ID!) {
  activeSubscription(appId: $appId, shopId: $shopId) {
    billingPeriod
    trialEndsAt
    cancelAtEndOfCycle
    items { handle }
    pendingUpdate { items { handle } }
  }
}`;

async function fetchActiveSubscription(shopId) {
  const res = await fetch(
    `https://partners.shopify.com/${process.env.SHOPIFY_PARTNER_ORG_ID}/api/${PARTNER_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        query: QUERY,
        variables: { appId: process.env.SHOPIFY_APP_GID, shopId },
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  let body = null;
  try {
    body = await res.json();
  } catch {
    // handled below
  }
  if (!res.ok || !body || body.errors)
    throw new Error(
      `Partner API request failed: ${JSON.stringify(body?.errors ?? res.status)}`,
    );
  // null only when the store has no active subscription for the app.
  return body.data?.activeSubscription ?? null;
}

/**
 * The store's plan as plain facts ({ key, name, isPro, variantLimit, canAuto,
 * canConnect, trialEndsAt, … }). `fresh` skips the 10 minute cache, for example
 * right after the merchant picked a plan.
 */
export async function getShopPlan(admin, shop, { fresh = false } = {}) {
  if (exempt(shop)) return planInfo("pro", { source: "exempt" });
  if (!billingConfigured()) return planInfo("pro", { source: "unconfigured" });
  const hit = cache.get(shop);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.info;
  try {
    const sub = await fetchActiveSubscription(await shopGid(admin, shop));
    const info = planInfo(planFromSubscription(sub), {
      source: "shopify",
      subscribed: Boolean(sub),
      trialEndsAt: sub?.trialEndsAt || null,
      cancelAtEndOfCycle: Boolean(sub?.cancelAtEndOfCycle),
      pendingKey: sub?.pendingUpdate
        ? planFromSubscription(sub.pendingUpdate)
        : null,
    });
    cache.set(shop, { at: Date.now(), info });
    return info;
  } catch (error) {
    console.error(`[gold-price] plan check failed for ${shop}:`, error.message);
    return hit?.info || planInfo("pro", { source: "error" });
  }
}

/** Forget a store's cached plan (on uninstall). */
export function forgetShopPlan(shop) {
  cache.delete(shop);
  shopIds.delete(shop);
}
