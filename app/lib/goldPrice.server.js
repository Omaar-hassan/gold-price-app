// Live global gold and silver prices (XAU/USD, XAG/USD spot) and the exchange rate
// from USD to the store's own Shopify currency (EGP, AED, EUR, ...).
//
// Sources (all free, no API key):
//   Gold spot:  https://api.gold-api.com/price/XAU            (live, updates every few seconds)
//   Silver spot: https://api.gold-api.com/price/XAG           (live)
//   USD rates:  https://open.er-api.com/v6/latest/USD         (all currencies, updates daily)
//   Fallback:   https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api  (daily XAU + all currencies)
//
// The merchant can pick another source on the Metal Rates page (Edahab, GoldAPI.io,
// Metals-API, CommodityPriceAPI, goldprice.dev): see app/lib/priceSources.js. If the
// chosen source fails and has no recent price, the built-in source is shown instead
// with a clear warning, and automatic updates are paused (never a silent switch).
//
// Results are cached in memory so every dashboard poll does not hit the providers.

import { createHash } from "node:crypto";
import db from "../db.server";
import { decrypt } from "./crypto.server";
import {
  DEFAULT_SOURCE,
  SOURCE_BY_ID,
  cleanSourceId,
  fetchFromSource,
  refreshMinutes,
} from "./priceSources";

const GOLD_TTL_MS = 30 * 1000;
const FX_TTL_MS = 60 * 60 * 1000;
// A rate older than this is "outdated": the dashboard warns and price updates are
// blocked (unless the merchant enters a manual rate) instead of using it silently.
// The providers publish once a day, so a healthy rate is at most ~24 hours old.
export const FX_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;

const cache = {
  gold: null, // { usdPerOunce, source, updatedAt, fetchedAt }
  silver: null, // { usdPerOunce, source, updatedAt, fetchedAt }
  fx: null, // { rates: { EGP: 47.6, AED: 3.67, ... }, source, updatedAt, fetchedAt }
  // "src:<source>:<key tag>": { gold, silver, local, fetchedAt } for chosen sources.
};
// Last failure per cache key, so a failing (maybe paid) source is not called on
// every dashboard poll: { at, error }.
const failures = {};
const FAIL_BACKOFF_MS = 5 * 60 * 1000;

/** fetch for the price sources: JSON (or text) answer, error with .status on a bad status. */
async function http(url, { method = "GET", headers = {}, body, text } = {}) {
  const res = await fetch(url, {
    method,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  });
  if (!res.ok) {
    let detail = "";
    try {
      const data = await res.json();
      detail =
        data?.error?.info ||
        data?.error?.message ||
        (typeof data?.error === "string" ? data.error : "") ||
        data?.message ||
        "";
    } catch {
      // not JSON
    }
    const error = new Error(
      `${new URL(url).hostname} responded ${res.status}${detail ? `: ${detail}` : ""}`,
    );
    error.status = res.status;
    throw error;
  }
  return text ? res.text() : res.json();
}

async function getJson(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`${url} responded ${res.status}`);
  return res.json();
}

const FALLBACK_URLS = [
  "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json",
  "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
];

async function fetchFallbackRates() {
  let lastError;
  for (const url of FALLBACK_URLS) {
    try {
      const data = await getJson(url);
      if (data?.usd) return { rates: data.usd, date: data.date };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error("Fallback rates unavailable");
}

async function fetchSpot(symbol) {
  try {
    const data = await getJson(`https://api.gold-api.com/price/${symbol}`);
    const price = Number(data?.price);
    if (!(price > 0))
      throw new Error(`gold-api.com returned no ${symbol} price`);
    return {
      usdPerOunce: price,
      source: "gold-api.com",
      updatedAt: data.updatedAt || new Date().toISOString(),
    };
  } catch (primaryError) {
    // Fallback: currency-api lists how many ounces of the metal 1 USD buys.
    const { rates, date } = await fetchFallbackRates();
    const perUsd = Number(rates?.[symbol.toLowerCase()]);
    if (!(perUsd > 0)) throw primaryError;
    return {
      usdPerOunce: 1 / perUsd,
      source: "currency-api (daily)",
      updatedAt: date ? new Date(date).toISOString() : new Date().toISOString(),
    };
  }
}

const fetchGold = () => fetchSpot("XAU");
const fetchSilver = () => fetchSpot("XAG");

// One request gives the USD rate for every currency, so all stores share it.
async function fetchFx() {
  try {
    const data = await getJson("https://open.er-api.com/v6/latest/USD");
    if (data?.result !== "success" || !data.rates || !(data.rates.EGP > 0))
      throw new Error("open.er-api.com returned no rates");
    return {
      rates: data.rates,
      source: "open.er-api.com",
      updatedAt: data.time_last_update_unix
        ? new Date(data.time_last_update_unix * 1000).toISOString()
        : new Date().toISOString(),
    };
  } catch (primaryError) {
    const { rates, date } = await fetchFallbackRates();
    if (!rates || !(Number(rates.egp) > 0)) throw primaryError;
    const upper = {};
    for (const [code, value] of Object.entries(rates))
      if (/^[a-z]{3}$/.test(code)) upper[code.toUpperCase()] = Number(value);
    return {
      rates: upper,
      source: "currency-api (daily)",
      updatedAt: date ? new Date(date).toISOString() : new Date().toISOString(),
    };
  }
}

/** USD -> currency from the shared rates table: { rate, error }. */
function rateFor(fx, currency) {
  if (currency === "USD") return { rate: 1 };
  const rate = Number(fx?.rates?.[currency]);
  if (rate > 0) return { rate };
  if (!fx?.rates)
    return { rate: null, error: fx?.error || "rates unavailable" };
  return { rate: null, error: `no exchange rate published for ${currency}` };
}

async function cached(key, ttl, fetcher) {
  const now = Date.now();
  const hit = cache[key];
  if (hit && now - hit.fetchedAt < ttl) return { ...hit, stale: false };
  const failed = failures[key];
  if (failed && now - failed.at < Math.min(ttl, FAIL_BACKOFF_MS)) {
    if (hit) return { ...hit, stale: true, error: failed.error };
    return { stale: true, error: failed.error };
  }
  try {
    const fresh = { ...(await fetcher()), fetchedAt: now };
    cache[key] = fresh;
    delete failures[key];
    return { ...fresh, stale: false };
  } catch (error) {
    console.error(
      `[gold-price] ${key.split(":").slice(0, 2).join(":")} fetch failed:`,
      error.message,
    );
    failures[key] = { at: now, error: error.message };
    if (hit) return { ...hit, stale: true, error: error.message };
    return { stale: true, error: error.message };
  }
}

const keyTag = (apiKey) =>
  apiKey
    ? createHash("sha256").update(String(apiKey)).digest("hex").slice(0, 12)
    : "none";

/** Forget a source's cached price and failure (after a new key is saved). */
export function clearSourceCache(sourceId) {
  for (const k of Object.keys(cache))
    if (k.startsWith(`src:${sourceId}:`)) delete cache[k];
  for (const k of Object.keys(failures))
    if (k.startsWith(`src:${sourceId}:`)) delete failures[k];
}

/**
 * Try a source once, without the cache: { ok, gold, silver, local } or { ok: false, error }.
 * Used by "Test and use" before a source is switched on.
 */
export async function testSource(sourceId, apiKey) {
  try {
    const r = await fetchFromSource(sourceId, apiKey, http);
    return { ok: true, gold: r.gold, silver: r.silver, local: r.local || null };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/**
 * Returns the latest live market data, priced in `currency` (the store's Shopify
 * currency, e.g. "EGP"):
 * { currency, usdPerOunce, silverUsdPerOunce, usdRate, perGram24, gold, silver, fx,
 *   priceSource, ok, fetchedAt }
 * usdRate = how many units of `currency` one US dollar buys (1 for USD). With
 * Edahab it is the Egyptian "gold dollar", so 24K per gram = Edahab's price.
 * fx.outdated = the rate is older than FX_MAX_AGE_MS (or missing).
 * opts: { source, apiKey, refreshMin } = the shop's chosen source (default: built in).
 * priceSource.fallback = the chosen source failed and the built-in one is shown.
 */
export async function getLiveGoldPrice(currency = "EGP", opts = {}) {
  const sourceId = cleanSourceId(opts.source);
  const meta = SOURCE_BY_ID[sourceId];
  const fxPromise = cached("fx", FX_TTL_MS, fetchFx);

  let gold = null;
  let silver = null;
  let local = null;
  let problem = null;
  if (sourceId !== DEFAULT_SOURCE) {
    if (meta.egpOnly && currency !== "EGP") {
      problem = `${meta.short} only has prices in Egyptian pounds (EGP), but your store uses ${currency}.`;
    } else {
      const ttl = refreshMinutes(sourceId, opts.refreshMin) * 60 * 1000;
      const r = await cached(
        `src:${sourceId}:${keyTag(opts.apiKey)}`,
        ttl,
        () => fetchFromSource(sourceId, opts.apiKey, http),
      );
      if (r.gold) {
        const feed = (f) => ({
          usdPerOunce: f.usdPerOunce,
          updatedAt: f.updatedAt,
          source: meta.short,
          stale: Boolean(r.stale || f.stale),
          error: r.error || null,
        });
        gold = feed(r.gold);
        if (r.silver) silver = feed(r.silver);
        local = r.local || null;
      } else {
        problem = `${meta.short} is not working right now (${r.error || "no price"}).`;
      }
    }
  }
  const [defaultGold, defaultSilver, fx] = await Promise.all([
    gold ? null : cached("gold", GOLD_TTL_MS, fetchGold),
    silver ? null : cached("silver", GOLD_TTL_MS, fetchSilver),
    fxPromise,
  ]);
  if (!gold) gold = defaultGold;
  if (!silver) silver = defaultSilver;

  const usdPerOunce = gold.usdPerOunce || null;
  const silverUsdPerOunce = silver.usdPerOunce || null;
  const fxFeed = (() => {
    if (local && currency === local.currency)
      return {
        rate: local.usdRate,
        source: `${meta.short} gold dollar`,
        updatedAt: gold.updatedAt,
        stale: gold.stale,
        error: gold.error,
      };
    const { rate, error } = rateFor(fx, currency);
    return {
      rate,
      source: fx.source,
      updatedAt: fx.updatedAt,
      stale: fx.stale,
      error: error || fx.error,
    };
  })();
  const usdRate = fxFeed.rate || null;
  const fxUpdatedAt = currency === "USD" ? null : fxFeed.updatedAt || null;
  const outdated =
    currency !== "USD" &&
    (!usdRate ||
      !fxUpdatedAt ||
      Date.now() - new Date(fxUpdatedAt).getTime() > FX_MAX_AGE_MS);
  const live = {
    ok: Boolean(usdPerOunce && usdRate),
    currency,
    usdPerOunce,
    silverUsdPerOunce,
    usdRate,
    perGram24:
      usdPerOunce && usdRate ? (usdPerOunce / 31.1034768) * usdRate : null,
    gold: {
      source: gold.source || null,
      updatedAt: gold.updatedAt || null,
      stale: gold.stale,
      error: gold.error || null,
    },
    silver: {
      source: silver.source || null,
      updatedAt: silver.updatedAt || null,
      stale: silver.stale,
      error: silver.error || null,
    },
    fx: {
      source: currency === "USD" ? "none needed" : fxFeed.source || null,
      updatedAt: fxUpdatedAt,
      stale: currency === "USD" ? false : fxFeed.stale,
      outdated,
      error: currency === "USD" ? null : fxFeed.error || null,
    },
    priceSource: {
      id: sourceId,
      name: meta.name,
      short: meta.short,
      fallback: Boolean(problem),
      problem,
    },
    fetchedAt: new Date().toISOString(),
  };
  if (!problem && (!gold.stale || !silver.stale)) recordDailyRates(live);
  return live;
}

// API keys per shop and source, decrypted, kept in memory for a few minutes.
const keyMemo = new Map(); // "shop|source" -> { key, at }
const KEY_MEMO_MS = 5 * 60 * 1000;

async function sourceKey(shop, sourceId) {
  const memoKey = `${shop}|${sourceId}`;
  const hit = keyMemo.get(memoKey);
  if (hit && Date.now() - hit.at < KEY_MEMO_MS) return hit.key;
  let key = "";
  try {
    const row = await db.priceSourceKey.findUnique({
      where: { shop_source: { shop, source: sourceId } },
    });
    key = row ? decrypt(row.secretEnc) : "";
  } catch (error) {
    console.error(
      "[gold-price] could not read price source key:",
      error.message,
    );
  }
  keyMemo.set(memoKey, { key, at: Date.now() });
  return key;
}

export function forgetSourceKey(shop, sourceId) {
  keyMemo.delete(`${shop}|${sourceId}`);
}

/** The live price from the source this shop chose (settings.priceSource). */
export async function getShopLivePrice(shop, settings, currency) {
  const source = cleanSourceId(settings?.priceSource);
  if (source === DEFAULT_SOURCE) return getLiveGoldPrice(currency);
  const meta = SOURCE_BY_ID[source];
  const apiKey = meta.needsKey ? await sourceKey(shop, source) : "";
  return getLiveGoldPrice(currency, {
    source,
    apiKey,
    refreshMin: settings.priceRefreshMin,
  });
}

// ---------------------------------------------------------------------------
// Daily history: one row per metal per day (the last price seen that day, Cairo time).
// Written at most every 10 minutes, only while someone has the app open
// (Render's free plan sleeps when idle), and never blocks the dashboard.
// ---------------------------------------------------------------------------

const HISTORY_EVERY_MS = 10 * 60 * 1000;
const lastHistoryWrite = new Map(); // currency -> time of last write

export function cairoDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function recordDailyRates(live) {
  const now = Date.now();
  const { currency } = live;
  // Never record an outdated or missing rate as today's price.
  if (!live.usdRate || live.fx.outdated) return;
  if (now - (lastHistoryWrite.get(currency) || 0) < HISTORY_EVERY_MS) return;
  lastHistoryWrite.set(currency, now);
  const day = cairoDay();
  const rows = [
    ["gold", live.usdPerOunce, live.gold.source],
    ["silver", live.silverUsdPerOunce, live.silver.source],
  ].filter(([, usd]) => usd > 0);
  Promise.all(
    rows.map(([metal, usdPerOunce, source]) => {
      const data = {
        usdPerOunce,
        usdEgp: live.usdRate,
        egpPerGram: (usdPerOunce / 31.1034768) * live.usdRate,
        source: source || "unknown",
      };
      return db.metalRate.upsert({
        where: { metal_day_currency: { metal, day, currency } },
        create: { metal, day, currency, ...data },
        update: data,
      });
    }),
  ).catch((error) => {
    console.error("[gold-price] could not save rate history:", error.message);
  });
}

/** Last `days` days of history, newest first: [{ day, gold, silver }] (price per gram in `currency`, pure metal, no premium). */
export async function recentRates(days = 14, currency = "EGP") {
  try {
    const rows = await db.metalRate.findMany({
      where: { currency },
      orderBy: { day: "desc" },
      take: days * 2,
    });
    const byDay = new Map();
    for (const r of rows) {
      if (!byDay.has(r.day))
        byDay.set(r.day, { day: r.day, gold: null, silver: null });
      byDay.get(r.day)[r.metal] = r.egpPerGram;
    }
    return [...byDay.values()].slice(0, days);
  } catch (error) {
    console.error("[gold-price] could not load rate history:", error.message);
    return [];
  }
}

/**
 * How much each live metal price moved since the last price recorded on an earlier
 * day. Returns [{ metal, pct }] for the metals in `metals` whose move is bigger than
 * maxPct (in either direction). Compares the price per gram in the store currency,
 * so a jump in the exchange rate counts too; falls back to the USD spot price when
 * this currency has no earlier day yet. No earlier price at all = nothing to compare.
 */
export async function rateJumps(live, metals, maxPct) {
  if (!(maxPct > 0)) return [];
  const today = cairoDay();
  const jumps = [];
  for (const metal of metals) {
    const usdNow =
      metal === "silver" ? live.silverUsdPerOunce : live.usdPerOunce;
    if (!(usdNow > 0)) continue;
    try {
      const sameCurrency = await db.metalRate.findFirst({
        where: { metal, currency: live.currency, day: { lt: today } },
        orderBy: { day: "desc" },
      });
      let pct = null;
      if (sameCurrency && live.usdRate > 0) {
        const now = (usdNow / 31.1034768) * live.usdRate;
        pct = ((now - sameCurrency.egpPerGram) / sameCurrency.egpPerGram) * 100;
      } else {
        const any = await db.metalRate.findFirst({
          where: { metal, day: { lt: today } },
          orderBy: { day: "desc" },
        });
        if (any) pct = ((usdNow - any.usdPerOunce) / any.usdPerOunce) * 100;
      }
      if (pct !== null && Math.abs(pct) > maxPct)
        jumps.push({ metal, pct: Math.round(pct * 10) / 10 });
    } catch (error) {
      console.error("[gold-price] could not compare rates:", error.message);
    }
  }
  return jumps;
}
