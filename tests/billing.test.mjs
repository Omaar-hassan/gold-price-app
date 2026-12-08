import test from "node:test";
import assert from "node:assert/strict";

const env = {
  SHOPIFY_PARTNER_ORG_ID: "123",
  SHOPIFY_PARTNER_API_ACCESS_TOKEN: "tok",
  SHOPIFY_APP_GID: "gid://shopify/App/9",
};
const admin = {
  graphql: async () => ({
    json: async () => ({ data: { shop: { id: "gid://shopify/Shop/5" } } }),
  }),
};

test("billing: unconfigured = Pro, Partner API answer decides, errors keep the last plan", async (t) => {
  const { getShopPlan, planSelectionUrl } = await import(
    "../app/lib/billing.server.js"
  );
  for (const k of Object.keys(env)) delete process.env[k];
  assert.equal(
    (await getShopPlan(admin, "a.myshopify.com")).source,
    "unconfigured",
  );
  assert.equal((await getShopPlan(admin, "a.myshopify.com")).key, "pro");

  Object.assign(process.env, env);
  let answer = {
    data: {
      activeSubscription: {
        items: [{ handle: "starter" }],
        trialEndsAt: "2026-12-15T00:00:00Z",
      },
    },
  };
  let calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    if (answer === "fail") return new Response("nope", { status: 500 });
    return new Response(JSON.stringify(answer), { status: 200 });
  });
  const p = await getShopPlan(admin, "b.myshopify.com");
  assert.equal(p.key, "starter");
  assert.equal(p.trialEndsAt, "2026-12-15T00:00:00Z");
  assert.equal(
    calls[0].url,
    "https://partners.shopify.com/123/api/2026-07/graphql.json",
  );
  assert.equal(calls[0].headers["X-Shopify-Access-Token"], "tok");
  assert.deepEqual(calls[0].body.variables, {
    appId: env.SHOPIFY_APP_GID,
    shopId: "gid://shopify/Shop/5",
  });

  // cached
  await getShopPlan(admin, "b.myshopify.com");
  assert.equal(calls.length, 1);

  // failure keeps last known plan
  answer = "fail";
  assert.equal(
    (await getShopPlan(admin, "b.myshopify.com", { fresh: true })).key,
    "starter",
  );
  // failure with nothing known = Pro
  assert.equal((await getShopPlan(admin, "c.myshopify.com")).source, "error");

  answer = { data: { activeSubscription: null } };
  assert.equal((await getShopPlan(admin, "d.myshopify.com")).key, "free");

  process.env.BILLING_EXEMPT_SHOPS = "e.myshopify.com, x.myshopify.com";
  assert.equal((await getShopPlan(admin, "e.myshopify.com")).source, "exempt");

  assert.equal(
    planSelectionUrl("cool-shop.myshopify.com"),
    "https://admin.shopify.com/store/cool-shop/charges/gold-price-editor-8/pricing_plans",
  );
});
