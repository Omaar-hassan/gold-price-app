// Where the live gold and silver price comes from. The merchant picks one source on
// the Metal Rates page; the default needs no account. Each provider's answer is
// turned into the same shape:
//   { gold: { usdPerOunce, updatedAt }, silver: { usdPerOunce, updatedAt } | null,
//     local?: { currency, gold24PerGram, silverPerGram, usdRate }, source }
// `local` is only set by Edahab, which publishes Egyptian market prices per gram.
//
// No server-only imports here, so the list can be shown in the browser and the
// parsers can be tested with fake answers.

export const TROY_OUNCE = 31.1034768;

export const DEFAULT_SOURCE = "default";

/**
 * requests: requests made per refresh (to estimate the monthly use of a paid plan).
 * refreshMin: suggested minutes between refreshes, sized for the free plan.
 */
export const PRICE_SOURCES = [
  {
    id: "default",
    name: "Global spot price (free, built in)",
    short: "gold-api.com",
    needsKey: false,
    requests: 0,
    refreshMin: 0.5,
    about:
      "Live global spot price from gold-api.com, converted with the daily exchange rate. No account needed.",
  },
  {
    id: "edahab",
    name: "Edahab (Egypt market price)",
    short: "Edahab",
    needsKey: false,
    requests: 1,
    refreshMin: 5,
    egpOnly: true,
    about:
      "Egyptian market price per gram (24K and silver 999 selling price) from the Edahab app. EGP stores only. This is not an official public API: Edahab can change or block it at any time.",
  },
  {
    id: "commoditypriceapi",
    name: "CommodityPriceAPI",
    short: "CommodityPriceAPI",
    needsKey: true,
    requests: 1,
    refreshMin: 60,
    signupUrl: "https://commoditypriceapi.com",
    about:
      "Gold and silver spot prices in USD per ounce. Paid plans (free trial available).",
  },
  {
    id: "goldapi",
    name: "GoldAPI.io",
    short: "GoldAPI.io",
    needsKey: true,
    requests: 2,
    refreshMin: 180,
    signupUrl: "https://www.goldapi.io",
    about:
      "Gold and silver spot prices in USD per ounce. Free plan has a small monthly request limit.",
  },
  {
    id: "metalsapi",
    name: "Metals-API",
    short: "Metals-API",
    needsKey: true,
    requests: 1,
    refreshMin: 360,
    signupUrl: "https://metals-api.com",
    about:
      "Gold and silver rates against USD. Free plan has a small monthly request limit.",
  },
  {
    id: "goldpricedev",
    name: "goldprice.dev",
    short: "goldprice.dev",
    needsKey: true,
    keyOptional: true,
    requests: 1,
    refreshMin: 15,
    signupUrl: "https://goldprice.dev",
    about:
      "Gold spot price in USD per ounce (15 minutes delayed on the free plan, 5,000 requests a month). Works without a key at a lower limit. Silver comes from the built-in source if your plan doesn't include it.",
  },
];

export const SOURCE_BY_ID = Object.fromEntries(
  PRICE_SOURCES.map((s) => [s.id, s]),
);

export const REFRESH_OPTIONS = [1, 5, 15, 30, 60, 180, 360, 720];

export function cleanSourceId(id) {
  return SOURCE_BY_ID[id] ? id : DEFAULT_SOURCE;
}

/** Minutes between refreshes for a source (the merchant's choice or the suggestion). */
export function refreshMinutes(id, chosen) {
  const source = SOURCE_BY_ID[cleanSourceId(id)];
  if (source.id === DEFAULT_SOURCE) return source.refreshMin;
  const n = Number(chosen);
  return REFRESH_OPTIONS.includes(n) ? n : source.refreshMin;
}

/** Most requests a month at this refresh rate (fewer when the app sleeps). */
export function monthlyRequests(id, minutes) {
  const source = SOURCE_BY_ID[cleanSourceId(id)];
  if (!source.requests) return 0;
  return Math.ceil(((30 * 24 * 60) / minutes) * source.requests);
}

// ---------------------------------------------------------------------------
// Parsers: provider answer -> { usdPerOunce, updatedAt }. Each throws a clear
// message when the answer has no usable price (bad key, plan limit, ...).
// ---------------------------------------------------------------------------

const positive = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const isoFrom = (v) => {
  if (v === null || v === undefined || v === "")
    return new Date().toISOString();
  if (typeof v === "number")
    return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

function providerError(name, data) {
  const msg =
    data?.error?.info ||
    data?.error?.message ||
    (typeof data?.error === "string" ? data.error : null) ||
    data?.message ||
    data?.detail;
  return new Error(msg ? `${name}: ${msg}` : `${name} returned no price`);
}

/** GoldAPI.io  GET /api/XAU/USD -> { price, timestamp, ... } (USD per ounce). */
export function parseGoldApi(data) {
  const price = positive(data?.price);
  if (!price) throw providerError("GoldAPI.io", data);
  return { usdPerOunce: price, updatedAt: isoFrom(data.timestamp) };
}

/**
 * Metals-API  GET /api/latest?base=USD&symbols=XAU,XAG
 * -> { success, timestamp, rates: { XAU: 0.00024, USDXAU: 4160 } }.
 * rates.XAU is ounces per 1 USD; newer answers also give USDXAU (USD per ounce).
 */
export function parseMetalsApi(data, symbol) {
  if (data?.success === false) throw providerError("Metals-API", data);
  const rates = data?.rates || {};
  let price = positive(rates[`USD${symbol}`]);
  if (!price) {
    const perUsd = positive(rates[symbol]);
    if (perUsd) price = perUsd < 1 ? 1 / perUsd : perUsd;
  }
  if (!price) throw providerError("Metals-API", data);
  return { usdPerOunce: price, updatedAt: isoFrom(data.timestamp) };
}

/**
 * CommodityPriceAPI  GET /v3/rates/latest?symbols=XAU,XAG
 * -> { success, timestamp, rates: { XAU: 4160.5 }, metadata: { XAU: { unit: "T.oz", quote: "USD" } } }.
 */
export function parseCommodityPriceApi(data, symbol) {
  if (data?.success === false) throw providerError("CommodityPriceAPI", data);
  const raw = data?.rates?.[symbol];
  const price = positive(
    raw && typeof raw === "object" ? (raw.rate ?? raw.close ?? raw.price) : raw,
  );
  if (!price) throw providerError("CommodityPriceAPI", data);
  const quote = data?.metadata?.[symbol]?.quote;
  if (quote && quote !== "USD")
    throw new Error(
      `CommodityPriceAPI: ${symbol} is quoted in ${quote}, not USD`,
    );
  return { usdPerOunce: price, updatedAt: isoFrom(data.timestamp) };
}

/**
 * goldprice.dev  GET /v1/prices -> { symbols: [{ symbol: "XAU", quote_currency: "USD",
 * unit: "troy_ounce", contract_type: "spot", price: "4164.22", computed_at }] }.
 * Returns null when the symbol isn't in the answer (e.g. silver on the free plan).
 */
export function parseGoldPriceDev(data, symbol) {
  const list = Array.isArray(data?.symbols) ? data.symbols : null;
  if (!list) throw providerError("goldprice.dev", data);
  const row = list.find(
    (r) =>
      r.symbol === symbol &&
      (r.quote_currency || "USD") === "USD" &&
      (r.unit || "troy_ounce") === "troy_ounce" &&
      (r.contract_type || "spot") === "spot",
  );
  if (!row) return null;
  const price = positive(row.price);
  if (!price) return null;
  return {
    usdPerOunce: price,
    updatedAt: isoFrom(row.computed_at),
    stale: row.is_stale === true,
  };
}

/**
 * Edahab  GET /api/prices -> { data: { gold24Ask, silver999Ask, ounceUSD,
 * silver_ounce, USDEGPask, updated_at } } (prices per gram in EGP).
 * The 24K selling price per gram is kept exactly. The "gold dollar" (the USD rate
 * the Egyptian market prices gold at) = 24K per gram × 31.1035 ÷ ounce price.
 */
export function parseEdahab(body) {
  const d = body?.data || {};
  const gold24 = positive(d.gold24Ask);
  if (!gold24) throw providerError("Edahab", body);
  const ounce = positive(d.ounceUSD);
  const usdEgp = positive(d.USDEGPask);
  const usdRate = ounce ? (gold24 * TROY_OUNCE) / ounce : usdEgp;
  if (!usdRate) throw new Error("Edahab: no ounce price or dollar rate");
  const usdPerOunce = ounce || (gold24 * TROY_OUNCE) / usdRate;
  const silver = positive(d.silver999Ask);
  const updatedAt = isoFrom(d.updated_at);
  return {
    gold: { usdPerOunce, updatedAt },
    silver: silver
      ? { usdPerOunce: (silver * TROY_OUNCE) / usdRate, updatedAt }
      : null,
    local: {
      currency: "EGP",
      gold24PerGram: gold24,
      silverPerGram: silver,
      usdRate,
      officialUsdRate: usdEgp,
    },
  };
}

// ---------------------------------------------------------------------------
// Fetchers. `http` is (url, { method, headers, body }) => parsed JSON, throwing on
// a bad status; the server passes a real one, tests pass a fake.
// ---------------------------------------------------------------------------

const edahabToken = { value: null };
const uuid = () =>
  (typeof crypto !== "undefined" && crypto.randomUUID?.()) ||
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
const EDAHAB = "https://edahab.focal-tech.com/api";

async function fetchEdahab(http) {
  const getPrices = () =>
    http(`${EDAHAB}/prices`, {
      headers: { Authorization: `Bearer ${edahabToken.value}` },
    });
  const login = async () => {
    const token = await http(`${EDAHAB}/v2/token/request`, {
      method: "POST",
      body: JSON.stringify({ device_id: uuid() }),
      text: true,
    });
    edahabToken.value = String(token || "")
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!edahabToken.value) throw new Error("Edahab: could not sign in");
  };
  if (!edahabToken.value) await login();
  let body;
  try {
    body = await getPrices();
  } catch (error) {
    if (error.status !== 401) throw error;
    await login();
    body = await getPrices();
  }
  return parseEdahab(body);
}

/** Fetch gold (and silver when the provider has it) from one source. */
export async function fetchFromSource(id, apiKey, http) {
  const key = String(apiKey || "").trim();
  const source = SOURCE_BY_ID[id];
  if (!source || id === DEFAULT_SOURCE)
    throw new Error(`Unknown price source ${id}`);
  if (source.needsKey && !source.keyOptional && !key)
    throw new Error(`${source.name} needs an API key`);
  const both = async (one) => {
    const [gold, silver] = await Promise.all([
      one("XAU"),
      one("XAG").catch(() => null),
    ]);
    return { gold, silver };
  };

  switch (id) {
    case "edahab":
      return fetchEdahab(http);
    case "goldapi":
      return both(async (symbol) =>
        parseGoldApi(
          await http(`https://www.goldapi.io/api/${symbol}/USD`, {
            headers: { "x-access-token": key },
          }),
        ),
      );
    case "metalsapi": {
      const data = await http(
        `https://metals-api.com/api/latest?access_key=${encodeURIComponent(key)}&base=USD&symbols=XAU,XAG`,
      );
      let silver = null;
      try {
        silver = parseMetalsApi(data, "XAG");
      } catch {
        silver = null;
      }
      return { gold: parseMetalsApi(data, "XAU"), silver };
    }
    case "commoditypriceapi": {
      const data = await http(
        "https://api.commoditypriceapi.com/v3/rates/latest?symbols=XAU,XAG",
        { headers: { "x-api-key": key } },
      );
      let silver = null;
      try {
        silver = parseCommodityPriceApi(data, "XAG");
      } catch {
        silver = null;
      }
      return { gold: parseCommodityPriceApi(data, "XAU"), silver };
    }
    case "goldpricedev": {
      const data = await http("https://api.goldprice.dev/v1/prices", {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      });
      const gold = parseGoldPriceDev(data, "XAU");
      if (!gold) throw providerError("goldprice.dev", data);
      return { gold, silver: parseGoldPriceDev(data, "XAG") };
    }
    default:
      throw new Error(`Unknown price source ${id}`);
  }
}

/** Reset the cached Edahab sign-in (tests). */
export function _resetEdahab() {
  edahabToken.value = null;
}
