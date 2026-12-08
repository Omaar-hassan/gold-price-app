// Actions for connected stores (Settings → Connected stores): save + test, remove,
// and copy prices now. The API key is encrypted before it is stored and never sent
// back to the browser.
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { actorOf } from "../lib/pages.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";
import {
  connectionSummary,
  removeConnection,
  saveOdooConnection,
  syncConnectedStores,
} from "../lib/stores.server";
import { logActivity } from "../lib/store.server";
import { getShopPlan } from "../lib/billing.server";
import { UPGRADE } from "../lib/plans";

export const action = async ({ request }) => {
  const { admin, session, sessionToken } = await authenticate.admin(request);
  const shop = session.shop;
  const actor = actorOf(sessionToken);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, { status: 400 });
  }
  const done = async (extra) =>
    json({
      intent: body.intent,
      connections: await connectionSummary(shop),
      ...extra,
    });
  try {
    if (body.intent === "saveOdoo" || body.intent === "sync") {
      const plan = await getShopPlan(admin, shop);
      if (!plan.canConnect)
        return json({ intent: body.intent, error: UPGRADE.connect });
    }
    if (body.intent === "saveOdoo") {
      const result = await saveOdooConnection(shop, body.odoo || {});
      if (result.error)
        return json({ intent: body.intent, error: result.error });
      await logActivity(
        shop,
        actor,
        "connection",
        `Connected Odoo (${result.test.products} products, ${result.test.currency || "currency unknown"}).`,
      );
      return done({ ok: true, test: result.test });
    }
    if (body.intent === "remove") {
      await removeConnection(shop, String(body.kind || ""));
      await logActivity(shop, actor, "connection", `Removed ${body.kind}.`);
      return done({ ok: true });
    }
    if (body.intent === "sync") {
      await syncConnectedStores(shop, shopifyConnector(admin, shop), actor);
      return done({ ok: true });
    }
    return json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("[gold-price] connection action failed:", error);
    return json(
      { intent: body.intent, error: "Something went wrong: " + error.message },
      { status: 500 },
    );
  }
};
