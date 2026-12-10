// Formulas per product category (Pro), used by the Pricing page:
// - GET:  how many products each formula prices, and how many clash.
// - POST: { formulaId, productIds } puts the picked products on that formula by
//         adding its tag (and taking off other formula tags). Never writes prices.
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { loadSettings, logActivity, setFormulaTag } from "../lib/store.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";
import { getShopPlan } from "../lib/billing.server";
import { planSettings, UPGRADE } from "../lib/plans";
import {
  DEFAULT_FORMULA_TAG,
  assignedCollectionIds,
  formulaCounts,
} from "../lib/pricing";
import { actorOf } from "../lib/pages.server";

const MAX_PICKED_PRODUCTS = 250;

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const [saved, plan] = await Promise.all([
    loadSettings(admin, session.shop),
    getShopPlan(admin, session.shop),
  ]);
  const settings = planSettings(saved, plan);
  try {
    const products = await shopifyConnector(admin, session.shop).listProducts({
      collectionIds: assignedCollectionIds(settings),
    });
    return json(formulaCounts(products, settings), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[gold-price] formula counts failed:", error.message);
    return json(
      { error: "Couldn't count products right now." },
      { status: 502 },
    );
  }
};

export const action = async ({ request }) => {
  const { admin, session, sessionToken } = await authenticate.admin(request);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, { status: 400 });
  }
  const plan = await getShopPlan(admin, session.shop);
  if (!plan.canAssignFormula)
    return json({ error: UPGRADE.assign }, { status: 402 });

  const settings = await loadSettings(admin, session.shop);
  const assignment = settings.formulaAssignments.find(
    (a) => a.formulaId === body.formulaId,
  );
  if (!assignment)
    return json(
      { error: "Save the formula's assignment first, then pick products." },
      { status: 400 },
    );
  const ids = [
    ...new Set(
      (Array.isArray(body.productIds) ? body.productIds : []).filter((id) =>
        /^gid:\/\/shopify\/Product\/\d+$/.test(String(id)),
      ),
    ),
  ];
  if (!ids.length)
    return json({ error: "No products picked." }, { status: 400 });
  if (ids.length > MAX_PICKED_PRODUCTS)
    return json(
      {
        error: `Pick up to ${MAX_PICKED_PRODUCTS} products at a time, or use a tag or collection for more.`,
      },
      { status: 400 },
    );

  const removeTags = [
    DEFAULT_FORMULA_TAG,
    ...settings.formulaAssignments.map((a) => a.tag),
  ];
  let updated = 0;
  const errors = [];
  for (const id of ids) {
    try {
      await setFormulaTag(admin, id, assignment.tag, removeTags);
      updated++;
    } catch (error) {
      errors.push(error.message);
    }
  }
  const name =
    settings.formulas.find((f) => f.id === assignment.formulaId)?.name ||
    assignment.formulaId;
  if (updated)
    await logActivity(
      session.shop,
      actorOf(sessionToken),
      "fix",
      `Put ${updated} product${updated === 1 ? "" : "s"} on the formula "${String(name).slice(0, 60)}" (tag ${assignment.tag}).`,
    );
  return json({
    ok: errors.length === 0,
    updated,
    error: errors.length
      ? `${errors.length} product(s) were not changed: ${errors[0]}`
      : null,
  });
};
