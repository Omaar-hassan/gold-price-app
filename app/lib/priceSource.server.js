// Choosing the gold price source (Metal Rates → Gold price source). A source is
// only switched on after it returned a real price, and its API key is encrypted
// before it is stored. Keys are never sent back to the browser.
import db from "../db.server";
import { canEncrypt, decrypt, encrypt } from "./crypto.server";
import {
  clearSourceCache,
  forgetSourceKey,
  testSource,
} from "./goldPrice.server";
import { DEFAULT_SOURCE, SOURCE_BY_ID, TROY_OUNCE } from "./priceSources";
import { loadSettings, logActivity, saveSettings } from "./store.server";

/** Sources that have a saved key for this shop: ["goldapi", ...]. */
export async function savedSourceKeys(shop) {
  try {
    const rows = await db.priceSourceKey.findMany({
      where: { shop },
      select: { source: true },
    });
    return rows.map((r) => r.source);
  } catch (error) {
    console.error(
      "[gold-price] could not list price source keys:",
      error.message,
    );
    return [];
  }
}

async function storedKey(shop, source) {
  const row = await db.priceSourceKey.findUnique({
    where: { shop_source: { shop, source } },
  });
  return row ? decrypt(row.secretEnc) : "";
}

/**
 * Test a source and, if it gives a price, make it the shop's source.
 * input: { source, apiKey (empty = keep the saved one), refreshMin }.
 * Returns { ok, settings, test } or { error }.
 */
export async function chooseSource({ admin, shop, actor, currency }, input) {
  const id = String(input.source || "");
  const meta = SOURCE_BY_ID[id];
  if (!meta) return { error: "Unknown price source." };
  if (meta.egpOnly && currency !== "EGP")
    return {
      error: `${meta.short} only has prices in Egyptian pounds (EGP), but your store uses ${currency}.`,
    };

  let apiKey = "";
  const newKey = String(input.apiKey || "")
    .trim()
    .slice(0, 500);
  if (meta.needsKey) {
    if (newKey && !canEncrypt())
      return {
        error:
          "The server has no ENCRYPTION_KEY yet, so the API key can't be stored safely. Add it on Render first.",
      };
    try {
      apiKey = newKey || (await storedKey(shop, id));
    } catch {
      apiKey = newKey;
    }
    if (!apiKey && !meta.keyOptional)
      return { error: `Enter your ${meta.short} API key.` };
  }

  let test = null;
  if (id !== DEFAULT_SOURCE) {
    test = await testSource(id, apiKey);
    if (!test.ok)
      return {
        error: `Couldn't get a price from ${meta.short}, so the source was not changed. ${test.error}`,
      };
  }

  if (meta.needsKey && newKey) {
    await db.priceSourceKey.upsert({
      where: { shop_source: { shop, source: id } },
      create: { shop, source: id, secretEnc: encrypt(newKey) },
      update: { secretEnc: encrypt(newKey) },
    });
  }
  forgetSourceKey(shop, id);
  clearSourceCache(id);

  const stored = await loadSettings(admin, shop);
  const settings = await saveSettings(
    admin,
    shop,
    {
      ...stored,
      priceSource: id,
      priceRefreshMin: id === DEFAULT_SOURCE ? "" : (input.refreshMin ?? ""),
    },
    currency,
  );
  await logActivity(
    shop,
    actor,
    "settings",
    `Gold price source set to ${meta.name}${meta.needsKey && newKey ? " (new API key saved)" : ""}.`,
  );
  return { ok: true, settings, test: test && summarizeTest(test, currency) };
}

/** Delete a saved key; if that source is in use, go back to the built-in source. */
export async function removeSourceKey(
  { admin, shop, actor, currency },
  source,
) {
  const meta = SOURCE_BY_ID[source];
  if (!meta) return { error: "Unknown price source." };
  await db.priceSourceKey.deleteMany({ where: { shop, source } });
  forgetSourceKey(shop, source);
  clearSourceCache(source);
  const stored = await loadSettings(admin, shop);
  let settings = stored;
  if (stored.priceSource === source) {
    settings = await saveSettings(
      admin,
      shop,
      { ...stored, priceSource: DEFAULT_SOURCE, priceRefreshMin: "" },
      currency,
    );
  }
  await logActivity(
    shop,
    actor,
    "settings",
    `Removed the ${meta.short} API key${stored.priceSource === source ? " and went back to the built-in price source" : ""}.`,
  );
  return { ok: true, settings };
}

/** What the test found, for the success message. */
function summarizeTest(test, currency) {
  const out = {
    goldUsdPerOunce: test.gold?.usdPerOunce || null,
    silverUsdPerOunce: test.silver?.usdPerOunce || null,
    hasSilver: Boolean(test.silver),
  };
  if (test.local && test.local.currency === currency) {
    out.gold24PerGram = test.local.gold24PerGram;
    out.silverPerGram = test.local.silverPerGram;
    out.goldDollar = Math.round(test.local.usdRate * 100) / 100;
  }
  out.gramUsd24 = out.goldUsdPerOunce ? out.goldUsdPerOunce / TROY_OUNCE : null;
  return out;
}
