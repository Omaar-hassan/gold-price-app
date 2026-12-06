import test from "node:test";
import assert from "node:assert/strict";
import {
  _resetEdahab,
  fetchFromSource,
  monthlyRequests,
  parseCommodityPriceApi,
  parseEdahab,
  parseGoldApi,
  parseGoldPriceDev,
  parseMetalsApi,
  refreshMinutes,
  TROY_OUNCE,
} from "../app/lib/priceSources.js";
import { karatPrices, normalizeSettings } from "../app/lib/pricing.js";

// Real Edahab answer shape (values from the uploaded price history).
const EDAHAB = {
  data: {
    id: 241148,
    gold24Ask: 7223,
    gold24Bid: 7189,
    gold21Ask: 6320,
    silver999Ask: 105,
    silver925Ask: 97.2,
    ounceUSD: 4421.3,
    silver_ounce: 67.4,
    USDEGPask: 51.27,
    updated_at: "2026-09-09T13:50:03.000000Z",
  },
};

test("Edahab: 24K and silver per gram come out exactly as Edahab publishes", () => {
  const r = parseEdahab(EDAHAB);
  assert.equal(r.gold.usdPerOunce, 4421.3);
  assert.equal(r.local.currency, "EGP");
  assert.ok(Math.abs(r.local.usdRate - (7223 * TROY_OUNCE) / 4421.3) < 1e-9);
  const prices = karatPrices(
    {
      usdPerOunce: r.gold.usdPerOunce,
      silverUsdPerOunce: r.silver.usdPerOunce,
      usdRate: r.local.usdRate,
    },
    normalizeSettings({}),
  );
  assert.ok(Math.abs(prices.gram24 - 7223) < 0.001);
  assert.ok(Math.abs(prices.byKarat["21"].price - 6320.125) < 0.001);
  assert.ok(Math.abs(prices.gramSilver - 105) < 0.001);
  assert.equal(r.gold.updatedAt, "2026-09-09T13:50:03.000Z");
});

test("Edahab: no price is an error, not zero", () => {
  assert.throws(() => parseEdahab({ data: {} }), /Edahab/);
  assert.throws(() => parseEdahab({ message: "Unauthenticated." }), /Unauth/);
});

test("Edahab: signs in, then re-signs in once when the token expires", async () => {
  _resetEdahab();
  const calls = [];
  let tokens = 0;
  let expired = true;
  const http = async (url, opts = {}) => {
    calls.push(url.replace("https://edahab.focal-tech.com/api", ""));
    if (url.endsWith("/v2/token/request")) {
      assert.equal(opts.method, "POST");
      assert.match(JSON.parse(opts.body).device_id, /^[0-9a-f-]{36}$/);
      tokens += 1;
      return `"tok${tokens}"`;
    }
    if (opts.headers.Authorization === "Bearer tok1" && expired) {
      expired = false;
      const e = new Error("401");
      e.status = 401;
      throw e;
    }
    assert.equal(opts.headers.Authorization, "Bearer tok2");
    return EDAHAB;
  };
  const r = await fetchFromSource("edahab", "", http);
  assert.equal(r.local.gold24PerGram, 7223);
  assert.deepEqual(calls, [
    "/v2/token/request",
    "/prices",
    "/v2/token/request",
    "/prices",
  ]);
  // Token is reused next time.
  await fetchFromSource("edahab", "", http);
  assert.equal(tokens, 2);
});

test("GoldAPI.io: gold + silver, key in x-access-token", async () => {
  const seen = [];
  const http = async (url, opts) => {
    seen.push([url, opts.headers["x-access-token"]]);
    return url.includes("XAU")
      ? { price: 4160.5, timestamp: 1765000000 }
      : { price: 52.1, timestamp: 1765000000 };
  };
  const r = await fetchFromSource("goldapi", " k1 ", http);
  assert.equal(r.gold.usdPerOunce, 4160.5);
  assert.equal(r.silver.usdPerOunce, 52.1);
  assert.deepEqual(
    seen.map((s) => s[1]),
    ["k1", "k1"],
  );
  assert.match(seen[0][0], /goldapi\.io\/api\/XAU\/USD$/);
  assert.throws(
    () => parseGoldApi({ error: "Invalid API Key" }),
    /Invalid API Key/,
  );
});

test("GoldAPI.io: a missing key is refused before any request", async () => {
  await assert.rejects(
    fetchFromSource("goldapi", "", async () => assert.fail("no call")),
    /needs an API key/,
  );
});

test("Metals-API: uses USDXAU, or inverts rates.XAU", () => {
  assert.equal(
    parseMetalsApi(
      { success: true, rates: { XAU: 0.00024, USDXAU: 4166.1 } },
      "XAU",
    ).usdPerOunce,
    4166.1,
  );
  const inv = parseMetalsApi({ success: true, rates: { XAU: 0.00025 } }, "XAU");
  assert.equal(inv.usdPerOunce, 4000);
  assert.throws(
    () =>
      parseMetalsApi(
        { success: false, error: { code: 101, info: "Invalid access key" } },
        "XAU",
      ),
    /Invalid access key/,
  );
});

test("Metals-API: one request for both metals, key in access_key", async () => {
  let n = 0;
  const r = await fetchFromSource("metalsapi", "abc", async (url) => {
    n += 1;
    assert.match(url, /access_key=abc&base=USD&symbols=XAU,XAG/);
    return {
      success: true,
      timestamp: 1765000000,
      rates: { XAU: 0.00025, XAG: 0.02 },
    };
  });
  assert.equal(n, 1);
  assert.equal(r.gold.usdPerOunce, 4000);
  assert.equal(r.silver.usdPerOunce, 50);
});

test("CommodityPriceAPI: rates in USD per ounce, key in x-api-key", async () => {
  const r = await fetchFromSource(
    "commoditypriceapi",
    "ck",
    async (url, opts) => {
      assert.equal(opts.headers["x-api-key"], "ck");
      assert.match(url, /\/v3\/rates\/latest\?symbols=XAU,XAG$/);
      return {
        success: true,
        timestamp: 1765000000,
        rates: { XAU: 4150.2, XAG: 51.3 },
        metadata: {
          XAU: { unit: "T.oz", quote: "USD" },
          XAG: { unit: "T.oz", quote: "USD" },
        },
      };
    },
  );
  assert.equal(r.gold.usdPerOunce, 4150.2);
  assert.equal(r.silver.usdPerOunce, 51.3);
  assert.throws(
    () =>
      parseCommodityPriceApi(
        { rates: { XAU: 1 }, metadata: { XAU: { quote: "EUR" } } },
        "XAU",
      ),
    /EUR/,
  );
  assert.throws(
    () =>
      parseCommodityPriceApi(
        { success: false, message: "Invalid API key" },
        "XAU",
      ),
    /Invalid API key/,
  );
});

test("goldprice.dev: gold from the spot list; silver may be missing; key optional", async () => {
  const answer = {
    symbols: [
      {
        symbol: "XAU",
        quote_currency: "USD",
        unit: "troy_ounce",
        contract_type: "spot",
        price: "4164.22",
        is_stale: false,
        computed_at: "2026-10-19T12:45:06.720397+00:00",
      },
      {
        symbol: "HG",
        quote_currency: "USD",
        unit: "pound",
        contract_type: "spot",
        price: "4.5",
      },
    ],
    delayed_minutes: 15,
  };
  const r = await fetchFromSource("goldpricedev", "", async (url, opts) => {
    assert.equal(opts.headers.Authorization, undefined);
    return answer;
  });
  assert.equal(r.gold.usdPerOunce, 4164.22);
  assert.equal(r.silver, null);
  await fetchFromSource("goldpricedev", "ga_live_x", async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer ga_live_x");
    return answer;
  });
  assert.equal(parseGoldPriceDev(answer, "HG"), null); // per pound, not ounce
  await assert.rejects(
    fetchFromSource("goldpricedev", "", async () => ({
      detail: "Rate limited",
    })),
    /Rate limited/,
  );
});

test("refresh interval and monthly request estimate", () => {
  assert.equal(refreshMinutes("goldapi", ""), 180);
  assert.equal(refreshMinutes("goldapi", "60"), 60);
  assert.equal(refreshMinutes("goldapi", "7"), 180); // not an option
  assert.equal(monthlyRequests("goldapi", 180), 480); // 2 requests per check
  assert.equal(monthlyRequests("default", 1), 0);
});

test("settings keep a valid source and drop unknown ones", () => {
  assert.equal(normalizeSettings({}).priceSource, "default");
  assert.equal(
    normalizeSettings({ priceSource: "nope" }).priceSource,
    "default",
  );
  const s = normalizeSettings({
    priceSource: "metalsapi",
    priceRefreshMin: "60",
  });
  assert.equal(s.priceSource, "metalsapi");
  assert.equal(s.priceRefreshMin, 60);
  assert.equal(
    normalizeSettings({ priceSource: "default", priceRefreshMin: "60" })
      .priceRefreshMin,
    "",
  );
});
