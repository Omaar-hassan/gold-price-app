import test from "node:test";
import assert from "node:assert/strict";
import { odooConnector } from "../app/lib/connectors/odoo.server.js";

const config = {
  url: "https://shop.odoo.com",
  database: "shop",
  username: "me@shop.com",
  apiKey: "k",
};
const reply = (status, body) =>
  new Response(body === undefined ? "<html></html>" : JSON.stringify(body), {
    status,
  });

// Fake Odoo: `json2` answers /json/2 calls (or null = route missing), and
// JSON-RPC answers with `rpc`.
function fakeOdoo({ json2, rpc }) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(opts.body);
    calls.push(path);
    if (path.startsWith("/json/2/")) {
      if (!json2) return reply(303);
      return json2(path.slice(8), body, opts.headers);
    }
    return reply(200, { result: rpc(body.params) });
  };
  return calls;
}

const odooAnswers = (path) =>
  ({
    "res.users/context_get": { uid: 7 },
    "res.users/read": [{ tz: "Africa/Cairo", company_id: [1, "Co"] }],
    "res.company/read": [{ currency_id: [3, "EGP"] }],
    "product.template/search_count": 12,
  })[path];

test("Odoo 19+: uses JSON-2 with the key as a Bearer token", async () => {
  let headers;
  const calls = fakeOdoo({
    json2: (path, body, h) => {
      headers = h;
      return reply(200, odooAnswers(path));
    },
  });
  const result = await odooConnector(config, "s").testConnection();
  assert.deepEqual(result, { ok: true, currency: "EGP", products: 12 });
  assert.equal(headers.Authorization, "bearer k");
  assert.equal(headers["X-Odoo-Database"], "shop");
  assert.ok(calls.every((c) => c.startsWith("/json/2/")));
});

test("Odoo 19+: a refused key says so, without blaming the plan", async () => {
  fakeOdoo({
    json2: () => reply(401, { message: "Invalid apikey" }),
  });
  const result = await odooConnector(config, "s").testConnection();
  assert.equal(result.ok, false);
  assert.match(result.error, /did not accept the API key/);
  assert.doesNotMatch(result.error, /Custom plan/);
});

test("Odoo 18 and older: falls back to JSON-RPC", async () => {
  const calls = fakeOdoo({
    json2: null,
    rpc: ({ service, method, args }) => {
      if (service === "common") return 7;
      const [, , , model, m] = args;
      return odooAnswers(`${model}/${m}`);
    },
  });
  const result = await odooConnector(config, "s").testConnection();
  assert.deepEqual(result, { ok: true, currency: "EGP", products: 12 });
  assert.ok(calls.includes("/jsonrpc"));
  assert.equal(calls.filter((c) => c.startsWith("/json/2/")).length, 1);
});
