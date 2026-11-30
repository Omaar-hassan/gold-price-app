// Extra stores connected to a Shopify shop (Odoo now). After every price change in
// Shopify (apply, automatic update, undo, restore) the app copies the new prices
// to products in the extra store with the same SKU (Odoo: Internal Reference).
// Only variants the app itself prices are copied, never other Shopify products.
import db from "../db.server";
import { canEncrypt, decrypt, encrypt } from "./crypto.server";
import { cleanOdooUrl, odooConnector } from "./connectors/odoo.server";
import { logActivity } from "./store.server";
import { planCopyBySku } from "./sync";

export const STORE_KINDS = { odoo: "Odoo" };

/** What the Settings page shows. Never includes the API key. */
export async function connectionSummary(shop) {
  try {
    const rows = await db.storeConnection.findMany({ where: { shop } });
    return rows.map((r) => ({
      kind: r.kind,
      name: STORE_KINDS[r.kind] || r.kind,
      url: r.url,
      database: r.database,
      username: r.username,
      enabled: r.enabled,
      lastSyncAt: r.lastSyncAt?.toISOString() || null,
      lastStatus: r.lastStatus,
      lastError: r.lastError,
    }));
  } catch (error) {
    console.error("[gold-price] could not load connections:", error.message);
    return [];
  }
}

function connectorFor(row) {
  if (row.kind === "odoo")
    return odooConnector(
      {
        url: row.url,
        database: row.database,
        username: row.username,
        apiKey: decrypt(row.secretEnc),
      },
      row.shop,
    );
  throw new Error(`Unknown store type ${row.kind}`);
}

/**
 * Check the details and save them. input: { url, database, username, apiKey }.
 * An empty apiKey keeps the saved one. Returns { ok, test } or { error }.
 */
export async function saveOdooConnection(shop, input) {
  if (!canEncrypt())
    return {
      error:
        "The server has no ENCRYPTION_KEY yet, so the API key can't be stored safely. Add it on Render first.",
    };
  let url;
  try {
    url = cleanOdooUrl(input.url);
  } catch (error) {
    return { error: error.message };
  }
  const database = String(input.database || "")
    .trim()
    .slice(0, 200);
  const username = String(input.username || "")
    .trim()
    .slice(0, 200);
  if (!database || !username)
    return { error: "Enter the database name and the user's email." };
  const existing = await db.storeConnection.findUnique({
    where: { shop_kind: { shop, kind: "odoo" } },
  });
  const apiKey = String(input.apiKey || "").trim();
  if (!apiKey && !existing) return { error: "Enter the API key." };
  const row = {
    shop,
    kind: "odoo",
    url,
    database,
    username,
    secretEnc: apiKey ? encrypt(apiKey) : existing.secretEnc,
  };
  // Test before saving, so a wrong key is never stored as "connected".
  const test = await connectorFor(row).testConnection();
  if (!test.ok) return { error: test.error, test };
  await db.storeConnection.upsert({
    where: { shop_kind: { shop, kind: "odoo" } },
    create: { ...row, lastStatus: "Connected", lastError: null },
    update: { ...row, enabled: true, lastStatus: "Connected", lastError: null },
  });
  return { ok: true, test };
}

export async function removeConnection(shop, kind) {
  await db.storeConnection.deleteMany({ where: { shop, kind } });
}

const syncing = new Set();

/**
 * Copy Shopify prices to every connected store of `shop`. shopifyStore: the
 * Shopify connector. Never throws; the result is saved on the connection.
 */
export async function syncConnectedStores(shop, shopifyStore, actor) {
  if (syncing.has(shop)) return;
  let rows;
  try {
    rows = await db.storeConnection.findMany({
      where: { shop, enabled: true },
    });
  } catch {
    return;
  }
  if (!rows.length) return;
  syncing.add(shop);
  try {
    const [shopInfo, shopifyProducts, managed] = await Promise.all([
      shopifyStore.getStoreInfo(),
      shopifyStore.listProducts(),
      db.priceChange.findMany({
        where: { shop },
        distinct: ["variantId"],
        select: { variantId: true },
      }),
    ]);
    const managedIds = new Set(managed.map((m) => m.variantId));
    for (const row of rows) {
      const name = STORE_KINDS[row.kind] || row.kind;
      let status;
      let lastError = null;
      try {
        const other = connectorFor(row);
        const info = await other.getStoreInfo();
        if (
          info.currency &&
          shopInfo.currency &&
          info.currency !== shopInfo.currency
        )
          throw new Error(
            `${name} uses ${info.currency} but your Shopify store uses ${shopInfo.currency}, so prices were not copied.`,
          );
        const plan = planCopyBySku(
          shopifyProducts,
          managedIds,
          await other.listProducts(),
        );
        const result = plan.changes.length
          ? await other.setPrices(plan.changes)
          : { updated: [], errors: [] };
        status =
          `${plan.matched} matched by SKU, ${result.updated.length} updated` +
          (plan.multiVariant.length
            ? `, ${plan.multiVariant.length} skipped (has variants)`
            : "") +
          (plan.ambiguous.length
            ? `, ${plan.ambiguous.length} SKU(s) skipped (used twice in Shopify with different prices)`
            : "");
        if (result.errors.length) {
          lastError = result.errors
            .slice(0, 3)
            .map((e) => `${e.productTitle}: ${e.message}`)
            .join("; ");
          status += `, ${result.errors.length} failed`;
        }
        if (result.updated.length || result.errors.length)
          await logActivity(shop, actor, "sync", `${name}: ${status}.`);
      } catch (error) {
        status = "Not synced";
        lastError = error.message;
        await logActivity(shop, actor, "sync", `${name}: ${error.message}`);
      }
      await db.storeConnection.update({
        where: { id: row.id },
        data: { lastSyncAt: new Date(), lastStatus: status, lastError },
      });
    }
  } catch (error) {
    console.error(`[gold-price] store sync failed for ${shop}:`, error);
  } finally {
    syncing.delete(shop);
  }
}

/** Start a sync without making the merchant wait for it. */
export function queueSync(shop, shopifyStore, actor) {
  syncConnectedStores(shop, shopifyStore, actor).catch((error) =>
    console.error("[gold-price] store sync error:", error),
  );
}
