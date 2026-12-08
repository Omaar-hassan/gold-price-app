import { authenticate } from "../shopify.server";
import db from "../db.server";
import { forgetShopPlan } from "../lib/billing.server";

export const action = async ({ request }) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhook requests can trigger multiple times and after an app has already been uninstalled.
  // If this webhook already ran, the session may have been deleted previously.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }
  // Don't keep other stores' API keys after the app is removed.
  await db.storeConnection.deleteMany({ where: { shop } });
  await db.priceSourceKey.deleteMany({ where: { shop } });
  forgetShopPlan(shop);

  return new Response();
};
