// Actions for Metal Rates → Gold price source: test and use a source (saving its
// API key encrypted), or remove a saved key.
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { actorOf } from "../lib/pages.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";
import {
  removeSourceKey,
  savedSourceKeys,
  chooseSource,
} from "../lib/priceSource.server";
import { getShopPlan } from "../lib/billing.server";
import { UPGRADE } from "../lib/plans";
import { DEFAULT_SOURCE } from "../lib/priceSources";

export const action = async ({ request }) => {
  const { admin, session, sessionToken } = await authenticate.admin(request);
  const shop = session.shop;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    if (body.intent === "use" && String(body.source || "") !== DEFAULT_SOURCE) {
      const plan = await getShopPlan(admin, shop);
      if (!plan.canChooseSource)
        return json({ intent: body.intent, error: UPGRADE.source });
    }
    const shopInfo = await shopifyConnector(admin, shop).getStoreInfo();
    if (!shopInfo.currency)
      return json({
        intent: body.intent,
        error:
          "We couldn't read your store currency from Shopify. Please try again in a minute.",
      });
    const ctx = {
      admin,
      shop,
      actor: actorOf(sessionToken),
      currency: shopInfo.currency,
    };
    let result;
    if (body.intent === "use") result = await chooseSource(ctx, body);
    else if (body.intent === "removeKey")
      result = await removeSourceKey(ctx, String(body.source || ""));
    else return json({ error: "Unknown action" }, { status: 400 });
    if (result.error) return json({ intent: body.intent, error: result.error });
    return json({
      intent: body.intent,
      ...result,
      savedKeys: await savedSourceKeys(shop),
    });
  } catch (error) {
    console.error("[gold-price] price source action failed:", error);
    return json(
      { intent: body.intent, error: "Something went wrong: " + error.message },
      { status: 500 },
    );
  }
};
