import { useCallback, useMemo, useState } from "react";
import { json } from "@remix-run/node";
import {
  Link,
  useLoaderData,
  useRouteError,
  useSearchParams,
} from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  IndexTable,
  InlineStack,
  Modal,
  Page,
  Select,
  Tabs,
  Text,
  TextField,
  Thumbnail,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { FriendlyError } from "../components/FriendlyError";
import { authenticate } from "../shopify.server";
import { getShopLivePrice } from "../lib/goldPrice.server";
import { loadSettings, logActivity } from "../lib/store.server";
import {
  DEFAULT_FORMULA_TAG,
  DEFAULT_MAKING_TAG,
  PURITIES,
  PURITY_BY_KEY,
  assignedCollectionIds,
  karatPrices,
  productOverview,
  purityLabel,
} from "../lib/pricing";
import { getShopPlan } from "../lib/billing.server";
import { planSettings } from "../lib/plans";
import { shopFormat } from "../lib/format";
import { actorOf } from "../lib/pages.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";

export const meta = () => [{ title: "Products · Jewelry Evaluator" }];

// Read-only overview of every variant: what the app detected and whether it would
// be priced. It never changes prices; that stays Preview -> Apply on the dashboard.
export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const store = shopifyConnector(admin, session.shop);
  const [shopInfo, saved, plan] = await Promise.all([
    store.getStoreInfo(),
    loadSettings(admin, session.shop),
    getShopPlan(admin, session.shop),
  ]);
  // The plan may not allow every saved choice (after a downgrade).
  const settings = planSettings(saved, plan);
  const products = await store.listProducts({
    collectionIds: assignedCollectionIds(settings),
  });
  const currency = shopInfo.currency || settings.currency || "USD";
  const live = await getShopLivePrice(session.shop, settings, currency);
  const prices = karatPrices(live, settings);
  const overview = productOverview(products, settings, prices, {
    taxesIncluded: shopInfo.taxesIncluded,
  });
  return json({
    ...overview,
    groups: settings.makingGroups.map((g) => ({
      id: g.id,
      name: g.name,
      tag: g.tag,
    })),
    // Formulas per product category (Pro): the store default + assigned formulas.
    formulas: settings.formulaAssignments.length
      ? [
          {
            id: "default",
            name: `Store default (${
              settings.formulas.find((f) => f.id === settings.activeFormulaId)
                ?.name || "Classic"
            })`,
            tag: DEFAULT_FORMULA_TAG,
          },
          ...settings.formulaAssignments.map((a) => ({
            id: a.formulaId,
            name:
              settings.formulas.find((f) => f.id === a.formulaId)?.name ||
              a.formulaId,
            tag: a.tag,
          })),
        ]
      : [],
    liveOk: live.ok,
    shop: { currency, timeZone: shopInfo.timeZone || "UTC" },
  });
};

// Save the Fix form: metal + purity on the product and weight on the variant, as
// gold_price metafields, and the making group as a product tag. Never writes prices.
export const action = async ({ request }) => {
  const { admin, session, sessionToken } = await authenticate.admin(request);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, { status: 400 });
  }
  const gid = (v, type) =>
    new RegExp(`^gid://shopify/${type}/\\d+$`).test(String(v || ""));
  if (!gid(body.productId, "Product") || !gid(body.variantId, "ProductVariant"))
    return json({ error: "Unknown product." }, { status: 400 });

  const fix = {};
  if (body.karat) {
    const purity = PURITY_BY_KEY[body.karat];
    if (!purity)
      return json({ error: "Pick a karat or purity." }, { status: 400 });
    fix.metal = purity.metal;
    fix.karat = purity.metal === "gold" ? `${purity.key}K` : purity.key;
  }
  if (body.group) {
    // "default" or one of the store's groups. The other making tags are removed so
    // the product is in one group only.
    const settings = await loadSettings(admin, session.shop);
    const allTags = [
      DEFAULT_MAKING_TAG,
      ...settings.makingGroups.map((g) => g.tag),
    ];
    const group = settings.makingGroups.find((g) => g.id === body.group);
    if (body.group !== "default" && !group)
      return json({ error: "Pick a making group." }, { status: 400 });
    fix.makingTag = group ? group.tag : DEFAULT_MAKING_TAG;
    fix.removeTags = allTags.filter((t) => t !== fix.makingTag);
    fix.group = group ? group.name : "Default";
  }
  if (body.formula) {
    // "default" or an assigned formula. The other formula tags are removed so the
    // product is on one formula only (a tag beats any collection).
    const settings = planSettings(
      await loadSettings(admin, session.shop),
      await getShopPlan(admin, session.shop),
    );
    const assignment = settings.formulaAssignments.find(
      (a) => a.formulaId === body.formula,
    );
    if (body.formula !== "default" && !assignment)
      return json({ error: "Pick a formula." }, { status: 400 });
    fix.formulaTag = assignment ? assignment.tag : DEFAULT_FORMULA_TAG;
    fix.removeFormulaTags = [
      DEFAULT_FORMULA_TAG,
      ...settings.formulaAssignments.map((a) => a.tag),
    ];
    fix.formula = assignment
      ? settings.formulas.find((f) => f.id === assignment.formulaId)?.name
      : "store default";
  }
  if (body.weight !== undefined && body.weight !== "") {
    const w = Number(String(body.weight).replace(",", "."));
    if (!(w > 0 && w <= 100000))
      return json(
        { error: "Weight must be a number of grams above 0." },
        { status: 400 },
      );
    fix.weight = Math.round(w * 1000) / 1000;
  }
  if (!Object.keys(fix).length)
    return json({ error: "Nothing to save." }, { status: 400 });

  try {
    await shopifyConnector(admin, session.shop).saveProductFix(
      body.productId,
      body.variantId,
      fix,
    );
    await logActivity(
      session.shop,
      actorOf(sessionToken),
      "fix",
      `Fixed ${String(body.productTitle || "a product").slice(0, 200)}: ${Object.entries(
        fix,
      )
        .filter(
          ([k]) =>
            ![
              "makingTag",
              "removeTags",
              "formulaTag",
              "removeFormulaTags",
            ].includes(k),
        )
        .map(([k, v]) => `${k} ${v}${k === "weight" ? " g" : ""}`)
        .join(", ")}.`,
    );
    return json({ ok: true });
  } catch (error) {
    console.error("[gold-price] product fix failed:", error);
    return json(
      { error: "Shopify did not save it: " + error.message },
      { status: 502 },
    );
  }
};

const TABS = [
  { id: "all", label: "All" },
  { id: "ready", label: "Ready" },
  { id: "skipped", label: "Skipped" },
  { id: "excluded", label: "Switched off" },
];

const STATUS_BADGE = {
  ready: { tone: "success", label: "Ready" },
  skipped: { tone: "warning", label: "Skipped" },
  excluded: { tone: undefined, label: "Switched off" },
};

const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";

// "gid://shopify/Product/123" -> "shopify:admin/products/123" (opens in Shopify admin).
const adminLink = (gid) =>
  `shopify:admin/products/${String(gid).split("/").pop()}`;

function Detected({ value, source, missing }) {
  if (!value)
    return (
      <Text as="span" tone="critical">
        {missing}
      </Text>
    );
  return (
    <BlockStack gap="050">
      <span>{value}</span>
      {source && (
        <Text as="span" variant="bodySm" tone="subdued">
          from {source}
        </Text>
      )}
    </BlockStack>
  );
}

const PURITY_OPTIONS = [
  { label: "Choose…", value: "" },
  ...PURITIES.map((p) => ({
    label: `${p.metal === "gold" ? "Gold" : "Silver"} ${p.label}`,
    value: p.key,
  })),
];
// Small form to set what the app couldn't detect. Pre-filled with what it found.
function FixModal({ item, groups, formulas, onClose, onSaved }) {
  const [karat, setKarat] = useState(item.karat || "");
  const startGroup = item.groupMatchedBy ? item.groupId || "default" : "";
  const [group, setGroup] = useState(startGroup);
  const groupOptions = [
    { label: "Choose…", value: "" },
    { label: "Default (no group)", value: "default" },
    ...groups.map((g) => ({ label: `${g.name} (${g.tag})`, value: g.id })),
  ];
  // Start empty on a clash or a collection match, so saving without a choice
  // doesn't add a tag.
  const startFormula =
    item.formulaMatchedBy === "tag" && item.formulaId
      ? formulas.find((f) => f.id === item.formulaId && f.id !== "default")
          ?.id || "default"
      : "";
  const [formula, setFormula] = useState(startFormula);
  const formulaOptions = [
    { label: "Choose…", value: "" },
    ...formulas.map((f) => ({ label: `${f.name} (${f.tag})`, value: f.id })),
  ];
  const [weight, setWeight] = useState(item.weight ? String(item.weight) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const payload = {
      productId: item.productId,
      variantId: item.variantId,
      productTitle:
        item.variantTitle && item.variantTitle !== "Default Title"
          ? `${item.productTitle} (${item.variantTitle})`
          : item.productTitle,
    };
    // Only send what changed, so values found elsewhere are not copied needlessly.
    if (karat && karat !== item.karat) payload.karat = karat;
    if (group && group !== startGroup) payload.group = group;
    if (formula && formula !== startFormula) payload.formula = formula;
    if (weight && Number(weight) !== item.weight) payload.weight = weight;
    if (Object.keys(payload).length === 2) {
      onClose();
      return;
    }
    try {
      const res = await fetch("/app/products?_data=routes%2Fapp.products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setError(body?.error || `Could not save (error ${res.status}).`);
        setSaving(false);
        return;
      }
      await onSaved(item);
    } catch {
      setError(
        "Lost the connection to the app server. Please try again in a few seconds.",
      );
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Fix: ${item.productTitle}${item.variantTitle ? ` (${item.variantTitle})` : ""}`}
      primaryAction={{ content: "Save", onAction: save, loading: saving }}
      secondaryActions={[{ content: "Cancel", onAction: onClose }]}
    >
      <Modal.Section>
        <BlockStack gap="300">
          {error && (
            <Banner tone="critical">
              <p>{error}</p>
            </Banner>
          )}
          <Select
            label="Metal and karat / purity"
            options={PURITY_OPTIONS}
            value={karat}
            onChange={setKarat}
            helpText="Applies to every variant of this product."
          />
          <Select
            label="Making group"
            options={groupOptions}
            value={group}
            onChange={setGroup}
            helpText="Adds the group's tag to the product in Shopify. Applies to every variant."
          />
          {formulas.length > 0 && (
            <Select
              label="Formula"
              options={formulaOptions}
              value={formula}
              onChange={setFormula}
              helpText={
                item.formulaConflict
                  ? "This product matches more than one formula. Pick one: its tag beats any collection."
                  : "Adds the formula's tag to the product in Shopify. A tag beats any collection."
              }
            />
          )}
          <TextField
            label="Metal weight"
            type="number"
            suffix="g"
            value={weight}
            onChange={setWeight}
            helpText="For this variant only."
            autoComplete="off"
          />
          <Text as="p" variant="bodySm" tone="subdued">
            Saved on the product in Shopify (metafields{" "}
            <code>gold_price.*</code> and the <code>making:</code> tag), so it
            stays if you reinstall. This does not change the price: prices only
            change with Preview and Apply on the dashboard.
          </Text>
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}

export default function Products() {
  const loaded = useLoaderData();
  const [data, setData] = useState(loaded);
  const { money } = useMemo(() => shopFormat(data.shop), [data.shop]);
  // ?q= comes from the dashboard search box: search all products.
  const [searchParams] = useSearchParams();
  const initialQuery = searchParams.get("q") || "";
  const [tab, setTab] = useState(
    loaded.counts.skipped && !initialQuery ? 2 : 0,
  );
  const [query, setQuery] = useState(initialQuery);
  const [fixing, setFixing] = useState(null);
  const [notice, setNotice] = useState(null);

  // After a fix, reload the list so the new status shows. Plain fetch (see the
  // dashboard): a network error keeps the page instead of the error screen.
  const onSaved = useCallback(async (item) => {
    setFixing(null);
    try {
      const res = await fetch("/app/products?_data=routes%2Fapp.products");
      const next = res.ok ? await res.json() : null;
      if (next?.items) {
        setData(next);
        const now = next.items.find((i) => i.variantId === item.variantId);
        setNotice(
          now?.status === "ready"
            ? {
                tone: "success",
                text: `Saved. ${item.productTitle} is ready to be priced.`,
              }
            : {
                tone: "warning",
                text: `Saved. ${item.productTitle}: ${now?.reason || "still skipped"}.`,
              },
        );
        return;
      }
    } catch {
      // fall through
    }
    setNotice({
      tone: "success",
      text: "Saved. Reload the page to see the new status.",
    });
  }, []);

  const status = TABS[tab].id;
  const q = query.trim().toLowerCase();
  const items = data.items.filter(
    (i) =>
      (status === "all" || i.status === status) &&
      (!q ||
        [i.productTitle, i.variantTitle, i.sku]
          .join(" ")
          .toLowerCase()
          .includes(q)),
  );

  return (
    <Page
      fullWidth
      title="Products"
      subtitle="What the app found on each product, and whether it will be priced"
      backAction={{ content: "Dashboard", url: "/app" }}
    >
      <TitleBar title="Products" />
      <BlockStack gap="400">
        {data.formulaError && (
          <Banner tone="critical" title="Your formula has an error">
            <p>{data.formulaError}</p>
          </Banner>
        )}
        {!data.liveOk && (
          <Banner tone="warning" title="Live price unavailable">
            <p>
              New prices can&apos;t be calculated right now, so products using
              the live price show as skipped. Detection of karat, origin and
              weight below is still correct.
            </p>
          </Banner>
        )}

        {notice && (
          <Banner tone={notice.tone} onDismiss={() => setNotice(null)}>
            <p>{notice.text}</p>
          </Banner>
        )}

        <Card padding="0">
          <Tabs
            tabs={TABS.map((t) => ({
              id: t.id,
              content: `${t.label} (${data.counts[t.id]})`,
            }))}
            selected={tab}
            onSelect={setTab}
          />
          <Box padding="300">
            <TextField
              label="Search products"
              labelHidden
              placeholder="Search by product, variant or SKU"
              value={query}
              onChange={setQuery}
              clearButton
              onClearButtonClick={() => setQuery("")}
              autoComplete="off"
            />
          </Box>
          {items.length ? (
            <IndexTable
              resourceName={{ singular: "variant", plural: "variants" }}
              itemCount={items.length}
              selectable={false}
              headings={[
                { title: "Product" },
                { title: "Status" },
                { title: "Metal / purity" },
                { title: "Making group" },
                ...(data.formulas?.length ? [{ title: "Formula" }] : []),
                { title: "Weight" },
                { title: "Current", alignment: "end" },
                { title: "New", alignment: "end" },
                { title: "" },
              ]}
            >
              {items.map((i, index) => (
                <IndexTable.Row
                  id={i.variantId}
                  key={i.variantId}
                  position={index}
                >
                  <IndexTable.Cell>
                    <InlineStack gap="300" blockAlign="center" wrap={false}>
                      <Thumbnail
                        size="small"
                        alt=""
                        source={i.image || BLANK}
                      />
                      <BlockStack gap="050">
                        <a
                          href={adminLink(i.productId)}
                          target="_top"
                          style={{ color: "inherit", fontWeight: 600 }}
                        >
                          {i.productTitle}
                        </a>
                        {(i.variantTitle || i.sku) && (
                          <Text as="span" variant="bodySm" tone="subdued">
                            {[i.variantTitle, i.sku]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        )}
                      </BlockStack>
                    </InlineStack>
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <BlockStack gap="100">
                      <span>
                        <Badge tone={STATUS_BADGE[i.status].tone}>
                          {STATUS_BADGE[i.status].label}
                        </Badge>
                      </span>
                      {i.reason && (
                        <Text as="span" variant="bodySm" tone="subdued">
                          {i.reason}
                        </Text>
                      )}
                    </BlockStack>
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <Detected
                      value={i.karat ? purityLabel(i.karat) : null}
                      source={i.karatSource}
                      missing={
                        i.metal === "silver"
                          ? "Purity not found"
                          : "Karat not found"
                      }
                    />
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <Detected
                      value={i.groupName}
                      source={
                        i.groupMatchedBy === "tag"
                          ? "tag"
                          : i.groupMatchedBy === "origin"
                            ? `origin (${i.originSource})`
                            : i.groupName
                              ? "no tag"
                              : null
                      }
                      missing="No group"
                    />
                  </IndexTable.Cell>
                  {data.formulas?.length > 0 && (
                    <IndexTable.Cell>
                      <Detected
                        value={i.formulaName}
                        source={
                          i.formulaMatchedBy === "tag"
                            ? "tag"
                            : i.formulaMatchedBy === "collection"
                              ? "collection"
                              : i.formulaName
                                ? "store default"
                                : null
                        }
                        missing={i.formulaConflict ? "Clash" : "—"}
                      />
                    </IndexTable.Cell>
                  )}
                  <IndexTable.Cell>
                    <Detected
                      value={i.weight ? `${num.format(i.weight)} g` : null}
                      source={i.weightSource}
                      missing="Not found"
                    />
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <Text as="span" alignment="end" numeric tone="subdued">
                      {money.format(i.currentPrice)}
                    </Text>
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <Text
                      as="span"
                      alignment="end"
                      numeric
                      fontWeight="semibold"
                    >
                      {i.newPrice ? money.format(i.newPrice) : "—"}
                    </Text>
                  </IndexTable.Cell>
                  <IndexTable.Cell>
                    <InlineStack gap="200" wrap={false} blockAlign="center">
                      <Button
                        size="slim"
                        variant={i.status === "skipped" ? "primary" : undefined}
                        onClick={() => setFixing(i)}
                      >
                        {i.status === "skipped" ? "Fix" : "Edit"}
                      </Button>
                      <Link
                        to={`/app/price-history?variant=${encodeURIComponent(i.variantId)}`}
                      >
                        History
                      </Link>
                    </InlineStack>
                  </IndexTable.Cell>
                </IndexTable.Row>
              ))}
            </IndexTable>
          ) : (
            <Box padding="400">
              <Text as="p" tone="subdued">
                {data.counts.all
                  ? "No products match."
                  : "Your store has no products yet."}
              </Text>
            </Box>
          )}
        </Card>

        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingSm">
              How products are recognised
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              Karat or purity and weight are read from the product metafields
              first (keys like <code>karat</code>, <code>metal_weight</code>),
              then the title, tags, product type, variant title or SKU (for
              example &quot;21K&quot;, &quot;5.5g&quot;), and finally the
              shipping weight. The making group comes from a tag such as{" "}
              <code>making:imported</code>
              {data.formulas?.length
                ? ", and the formula from a tag such as formula:coins or a collection set on the Formula page"
                : ""}
              . Use Fix to set what is missing, or click a product name to edit
              it in Shopify. New prices here are an estimate; prices only change
              when you press Preview and Apply on the dashboard.
            </Text>
          </BlockStack>
        </Card>
      </BlockStack>
      <Box paddingBlockEnd="800" />
      {fixing && (
        <FixModal
          item={fixing}
          groups={data.groups || []}
          formulas={data.formulas || []}
          onClose={() => setFixing(null)}
          onSaved={onSaved}
        />
      )}
    </Page>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
