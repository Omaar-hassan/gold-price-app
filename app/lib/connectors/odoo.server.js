// The Odoo connector (Odoo Online, Odoo.sh or self-hosted, version 16+), using
// Odoo's external JSON-RPC API with a user's API key. Odoo Online only allows the
// external API on its Custom plan; testConnection() explains that if it is refused.
//
// Prices live on the product template (list_price). The app only changes
// products with a single variant, so one template = one price; products with
// several variants are reported and left alone.
import { assertConnector } from "./index.js";

const TIMEOUT_MS = 20000;

/** Only public https addresses (the server must not be pointed at internal hosts). */
export function cleanOdooUrl(input) {
  let url;
  try {
    url = new URL(String(input || "").trim());
  } catch {
    throw new Error("Enter your Odoo address, e.g. https://mycompany.odoo.com");
  }
  const allowHttp = process.env.ODOO_ALLOW_HTTP === "1"; // local tests only
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:"))
    throw new Error("The Odoo address must start with https://");
  const host = url.hostname.toLowerCase();
  const internal =
    /^(localhost|.*\.local|.*\.internal)$/.test(host) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.includes(":"); // IPv6 literals
  if (internal && !allowHttp)
    throw new Error("That address is not a public Odoo server.");
  return `${url.protocol}//${url.host}`;
}

class OdooError extends Error {}

async function rpc(baseUrl, service, method, args) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${baseUrl}/jsonrpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "call",
        params: { service, method, args },
        id: Date.now(),
      }),
      signal: controller.signal,
      redirect: "error",
    });
  } catch (error) {
    throw new OdooError(
      error.name === "AbortError"
        ? "Odoo did not answer in time."
        : `Could not reach Odoo (${error.message}).`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new OdooError(`Odoo answered with error ${res.status}.`);
  const body = await res.json().catch(() => null);
  if (!body) throw new OdooError("Odoo sent an answer the app can't read.");
  if (body.error) {
    const msg = body.error.data?.message || body.error.message || "unknown";
    throw new OdooError(`Odoo error: ${String(msg).slice(0, 300)}`);
  }
  return body.result;
}

/** config: { url, database, username, apiKey }. storeId: the Shopify shop it belongs to. */
export function odooConnector(config, storeId) {
  const baseUrl = cleanOdooUrl(config.url);
  const { database, username, apiKey } = config;
  let uid = null;

  const login = async () => {
    if (uid) return uid;
    const result = await rpc(baseUrl, "common", "authenticate", [
      database,
      username,
      apiKey,
      {},
    ]);
    if (!result)
      throw new OdooError(
        "Odoo refused the login. Check the database name, user email and API key.",
      );
    uid = result;
    return uid;
  };
  const call = async (model, method, args, kwargs = {}) =>
    rpc(baseUrl, "object", "execute_kw", [
      database,
      await login(),
      apiKey,
      model,
      method,
      args,
      kwargs,
    ]);

  // Every product the app can price: active, sellable products with exactly one
  // variant. Returns the connector's Product shape (id = template id).
  const listProducts = async () => {
    const variants = await call(
      "product.product",
      "search_read",
      [[["sale_ok", "=", true]]],
      {
        fields: ["id", "display_name", "default_code", "product_tmpl_id"],
        context: { active_test: true },
      },
    );
    const perTemplate = new Map();
    for (const v of variants) {
      const t = v.product_tmpl_id?.[0];
      if (!perTemplate.has(t)) perTemplate.set(t, []);
      perTemplate.get(t).push(v);
    }
    const templates = await call(
      "product.template",
      "read",
      [[...perTemplate.keys()]],
      { fields: ["id", "name", "list_price"] },
    );
    return templates.map((t) => {
      const vs = perTemplate.get(t.id) || [];
      return {
        id: `odoo:${t.id}`,
        title: t.name,
        status: "ACTIVE",
        productType: "",
        tags: [],
        image: null,
        metafields: [],
        multipleVariants: vs.length > 1,
        variants: vs.slice(0, 1).map((v) => ({
          id: `odoo:${t.id}`,
          title: "",
          price: String(t.list_price),
          sku: v.default_code || "",
          weightGrams: null,
          fixWeight: null,
        })),
      };
    });
  };

  const templateId = (id) => Number(String(id).replace(/^odoo:/, ""));

  return assertConnector({
    id: "odoo",
    name: "Odoo",
    storeId,
    capabilities: { productFix: false, taxSetting: false },
    async getStoreInfo() {
      const [user] = await call("res.users", "read", [[await login()]], {
        fields: ["tz", "company_id"],
      });
      const [company] = await call(
        "res.company",
        "read",
        [[user.company_id[0]]],
        { fields: ["currency_id"] },
      );
      return {
        currency: company.currency_id?.[1] || null,
        taxesIncluded: null,
        timeZone: user.tz || null,
      };
    },
    listProducts,
    async getPrices(ids) {
      const rows = await call(
        "product.template",
        "read",
        [ids.map(templateId)],
        { fields: ["id", "list_price"] },
      );
      return new Map(rows.map((r) => [`odoo:${r.id}`, r.list_price]));
    },
    // Safe to repeat: it sets the price, it doesn't add to it.
    async setPrices(changes) {
      const updated = [];
      const errors = [];
      for (const c of changes) {
        try {
          await call("product.template", "write", [
            [templateId(c.variantId)],
            { list_price: Math.round(Number(c.newPrice) * 100) / 100 },
          ]);
          updated.push(c);
        } catch (error) {
          errors.push({
            productId: c.productId,
            productTitle: c.productTitle,
            message: error.message,
          });
        }
      }
      return { updated, errors };
    },
    /** Checks the login and returns { ok, currency, products } or { ok: false, error }. */
    async testConnection() {
      try {
        const info = await this.getStoreInfo();
        const count = await call("product.template", "search_count", [
          [["sale_ok", "=", true]],
        ]);
        return { ok: true, currency: info.currency, products: count };
      } catch (error) {
        const msg = error.message || String(error);
        const planHint =
          /odoo\.com/.test(baseUrl) &&
          /access|denied|not allowed|forbidden|403|refused/i.test(msg)
            ? " Odoo Online only allows outside apps on its Custom plan (a free trial works)."
            : "";
        return { ok: false, error: msg + planHint };
      }
    },
  });
}
