import test from "node:test";
import assert from "node:assert/strict";
import { planCopyBySku } from "../app/lib/sync.js";
import { cleanOdooUrl } from "../app/lib/connectors/odoo.server.js";

const shopify = [
  { id: "p1", variants: [{ id: "v1", sku: "RING-21K", price: "24862" }] },
  { id: "p2", variants: [{ id: "v2", sku: "Bangle-18K", price: "51462" }] },
  { id: "p3", variants: [{ id: "v3", sku: "SOFA-1", price: "999" }] }, // not priced by the app
  { id: "p4", variants: [{ id: "v4", sku: "DUP", price: "10" }] },
  { id: "p5", variants: [{ id: "v5", sku: "DUP", price: "20" }] },
];
const managed = new Set(["v1", "v2", "v4", "v5"]);
const odoo = (id, sku, price, multipleVariants = false) => ({
  id,
  title: id,
  multipleVariants,
  variants: [{ id, sku, price: String(price) }],
});

test("copies managed Shopify prices to Odoo products with the same SKU", () => {
  const plan = planCopyBySku(shopify, managed, [
    odoo("odoo:1", "bangle-18k", 49000), // case-insensitive match
    odoo("odoo:2", "RING-21K", 24862), // already right
    odoo("odoo:3", "SOFA-1", 5), // Shopify product not priced by the app
    odoo("odoo:4", "DUP", 1), // ambiguous in Shopify
    odoo("odoo:5", "NOPE", 1),
    odoo("odoo:6", "RING-21K", 1, true), // has variants
  ]);
  assert.deepEqual(
    plan.changes.map((c) => [c.variantId, c.currentPrice, c.newPrice]),
    [["odoo:1", 49000, 51462]],
  );
  assert.equal(plan.matched, 2);
  assert.deepEqual(plan.ambiguous, ["dup"]);
  assert.deepEqual(plan.multiVariant, ["odoo:6"]);
});

test("Odoo address must be public https", () => {
  assert.equal(
    cleanOdooUrl("https://acme.odoo.com/web#home"),
    "https://acme.odoo.com",
  );
  assert.throws(() => cleanOdooUrl("http://acme.odoo.com"), /https/);
  assert.throws(() => cleanOdooUrl("https://localhost:8069"), /not a public/);
  assert.throws(() => cleanOdooUrl("https://192.168.1.5"), /not a public/);
  assert.throws(() => cleanOdooUrl("nonsense"), /Enter your Odoo address/);
});
