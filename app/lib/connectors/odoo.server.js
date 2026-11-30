// The Odoo connector (Odoo Online, Odoo.sh or self-hosted, version 16+), using a
// user's API key. Odoo 19 and newer (incl. current Odoo Online) get the JSON-2 API
// (POST /json/2/<model>/<method>, key as a Bearer token), which gives clear errors.
// Older versions don't have it (404), so the connector falls back to JSON-RPC.
// Odoo Online only allows the external API on its Custom plan.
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

class OdooError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const KEY_HELP =
  "Create a new key in Odoo (your profile, Account Security, New API Key) and paste it here.";

async function post(url, headers, body, redirect = "error") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect,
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
}

const shortMessage = (m) =>
  String(m || "unknown")
    .split("\n")[0]
    .slice(0, 300);

/** Odoo 19+: JSON-2. Returns { missing: true } if this Odoo doesn't have it. */
async function json2(baseUrl, database, apiKey, model, method, params) {
  const headers = { Authorization: `bearer ${apiKey}` };
  if (database) headers["X-Odoo-Database"] = database;
  const res = await post(
    `${baseUrl}/json/2/${model}/${method}`,
    headers,
    params,
    "manual", // older Odoo redirects unknown routes to its login page
  );
  const body = await res.json().catch(() => null);
  if (res.ok) return { result: body };
  // An HTML 404 page or a redirect: this Odoo has no JSON-2 (or the database
  // name is wrong, which JSON-RPC then reports clearly).
  if ((res.status === 404 || (res.status >= 300 && res.status < 400)) && !body)
    return { missing: true };
  const msg = shortMessage(body?.message);
  if (res.status === 401)
    throw new OdooError(
      `Odoo did not accept the API key (${msg}). ${KEY_HELP}`,
      401,
    );
  if (res.status === 403)
    throw new OdooError(`Odoo refused access: ${msg}`, 403);
  throw new OdooError(`Odoo error ${res.status}: ${msg}`, res.status);
}

async function jsonrpc(baseUrl, service, method, args) {
  const res = await post(
    `${baseUrl}/jsonrpc`,
    {},
    {
      jsonrpc: "2.0",
      method: "call",
      params: { service, method, args },
      id: Date.now(),
    },
  );
  if (!res.ok)
    throw new OdooError(`Odoo answered with error ${res.status}.`, res.status);
  const body = await res.json().catch(() => null);
  if (!body) throw new OdooError("Odoo sent an answer the app can't read.");
  if (body.error) {
    const msg = body.error.data?.message || body.error.message;
    if (/database .* does not exist/i.test(msg))
      throw new OdooError(
        "Odoo has no database with that name. On Odoo Online it is usually the part before .odoo.com.",
      );
    throw new OdooError(`Odoo error: ${shortMessage(msg)}`);
  }
  return body.result;
}

/**
 * One way to call Odoo, whatever its version. call(model, method, named) takes
 * JSON-2 style named arguments ({ ids, domain, fields, vals, context }).
 */
function odooClient({ baseUrl, database, username, apiKey }) {
  let mode = null; // "json2" or "jsonrpc", found on the first call
  let uid = null;

  const rpcLogin = async () => {
    if (uid) return uid;
    const result = await jsonrpc(baseUrl, "common", "authenticate", [
      database,
      username,
      apiKey,
      {},
    ]);
    if (!result)
      throw new OdooError(
        `Odoo refused the login. Check that the user email is the exact login of the user who made the API key, and the database name. ${KEY_HELP}`,
      );
    uid = result;
    return uid;
  };

  const viaRpc = async (model, method, named) => {
    const { ids, ...kwargs } = named;
    return jsonrpc(baseUrl, "object", "execute_kw", [
      database,
      await rpcLogin(),
      apiKey,
      model,
      method,
      ids ? [ids] : [],
      kwargs,
    ]);
  };

  const call = async (model, method, named = {}) => {
    if (mode !== "jsonrpc") {
      const out = await json2(baseUrl, database, apiKey, model, method, named);
      if (!out.missing) {
        mode = "json2";
        return out.result;
      }
      if (mode === "json2")
        throw new OdooError(`Odoo has no ${model}.${method}.`, 404);
      mode = "jsonrpc";
    }
    return viaRpc(model, method, named);
  };

  /** The id of the user the API key belongs to. */
  const userId = async () => {
    if (uid) return uid;
    const ctx = await call("res.users", "context_get");
    if (mode === "json2") uid = ctx.uid;
    return uid || rpcLogin();
  };

  return { call, userId, mode: () => mode };
}

/** config: { url, database, username, apiKey }. storeId: the Shopify shop it belongs to. */
export function odooConnector(config, storeId) {
  const baseUrl = cleanOdooUrl(config.url);
  const { call, userId } = odooClient({ ...config, baseUrl });

  // Every product the app can price: active, sellable products with exactly one
  // variant. Returns the connector's Product shape (id = template id).
  const listProducts = async () => {
    const variants = await call("product.product", "search_read", {
      domain: [["sale_ok", "=", true]],
      fields: ["id", "display_name", "default_code", "product_tmpl_id"],
      context: { active_test: true },
    });
    const perTemplate = new Map();
    for (const v of variants) {
      const t = v.product_tmpl_id?.[0];
      if (!perTemplate.has(t)) perTemplate.set(t, []);
      perTemplate.get(t).push(v);
    }
    const templates = perTemplate.size
      ? await call("product.template", "read", {
          ids: [...perTemplate.keys()],
          fields: ["id", "name", "list_price"],
        })
      : [];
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
      const [user] = await call("res.users", "read", {
        ids: [await userId()],
        fields: ["tz", "company_id"],
      });
      const [company] = await call("res.company", "read", {
        ids: [user.company_id[0]],
        fields: ["currency_id"],
      });
      return {
        currency: company.currency_id?.[1] || null,
        taxesIncluded: null,
        timeZone: user.tz || null,
      };
    },
    listProducts,
    async getPrices(ids) {
      const rows = await call("product.template", "read", {
        ids: ids.map(templateId),
        fields: ["id", "list_price"],
      });
      return new Map(rows.map((r) => [`odoo:${r.id}`, r.list_price]));
    },
    // Safe to repeat: it sets the price, it doesn't add to it.
    async setPrices(changes) {
      const updated = [];
      const errors = [];
      for (const c of changes) {
        try {
          await call("product.template", "write", {
            ids: [templateId(c.variantId)],
            vals: { list_price: Math.round(Number(c.newPrice) * 100) / 100 },
          });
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
        const count = await call("product.template", "search_count", {
          domain: [["sale_ok", "=", true]],
        });
        return { ok: true, currency: info.currency, products: count };
      } catch (error) {
        const msg = error.message || String(error);
        // Only blame the plan when Odoo itself says access is not allowed.
        const planHint =
          /odoo\.com/.test(baseUrl) &&
          (error.status === 403 ||
            /plan|subscription|not allowed|forbidden/i.test(msg))
            ? " Odoo Online only allows outside apps on its Custom plan (a free trial works)."
            : "";
        return { ok: false, error: msg + planHint };
      }
    },
  });
}
