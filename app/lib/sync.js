// Pure helpers for copying Shopify prices to connected stores (no server imports,
// so they run in unit tests).

/**
 * Which extra-store prices to change so they match Shopify, matched by SKU
 * (case-insensitive). Only Shopify variants in managedVariantIds (the ones the app
 * prices) are used. A SKU used twice in Shopify with different prices is skipped.
 */
export function planCopyBySku(
  shopifyProducts,
  managedVariantIds,
  otherProducts,
) {
  const bySku = new Map();
  const ambiguous = new Set();
  for (const p of shopifyProducts)
    for (const v of p.variants) {
      if (!managedVariantIds.has(v.id) || !v.sku) continue;
      const sku = v.sku.trim().toLowerCase();
      const price = Number(v.price);
      if (!(price > 0)) continue;
      if (bySku.has(sku) && bySku.get(sku) !== price) ambiguous.add(sku);
      bySku.set(sku, price);
    }
  const changes = [];
  let matched = 0;
  const multiVariant = [];
  for (const p of otherProducts) {
    const v = p.variants[0];
    const sku = v?.sku?.trim().toLowerCase();
    if (!sku || !bySku.has(sku) || ambiguous.has(sku)) continue;
    if (p.multipleVariants) {
      multiVariant.push(p.title);
      continue;
    }
    matched++;
    const newPrice = bySku.get(sku);
    const currentPrice = Number(v.price);
    if (Math.abs(newPrice - currentPrice) >= 0.005)
      changes.push({
        productId: p.id,
        variantId: v.id,
        productTitle: p.title,
        variantTitle: "",
        sku: v.sku,
        currentPrice,
        newPrice,
      });
  }
  return { changes, matched, multiVariant, ambiguous: [...ambiguous] };
}
