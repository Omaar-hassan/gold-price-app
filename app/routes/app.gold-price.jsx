import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { getShopLivePrice } from "../lib/goldPrice.server";
import { loadSettings } from "../lib/store.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";
import { getShopPlan } from "../lib/billing.server";
import { planSettings } from "../lib/plans";

// Polled by the dashboard every 30 seconds to keep the live price fresh, in the
// store's own currency.
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const [shopInfo, saved, plan] = await Promise.all([
    shopifyConnector(admin, session.shop).getStoreInfo(),
    loadSettings(admin, session.shop),
    getShopPlan(admin, session.shop),
  ]);
  const settings = planSettings(saved, plan);
  const currency = shopInfo.currency || settings.currency || "USD";
  const live = await getShopLivePrice(session.shop, settings, currency);
  return json(live, { headers: { "Cache-Control": "no-store" } });
};
