// Cards for the Pricing page: formula, making charges, optional costs, VAT, rules.
import { useCallback, useEffect, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Checkbox,
  Collapsible,
  InlineGrid,
  InlineStack,
  Link,
  Select,
  Tag,
  Text,
  TextField,
} from "@shopify/polaris";
import {
  DEFAULT_FORMULA_TAG,
  DEFAULT_MAKING_TAG,
  formulaTag,
  MAKING_TAG_PREFIX,
  MAX_MAKING_GROUPS,
  MAX_WEIGHT_TIERS,
  PURITIES,
  makingCharge,
  makingTag,
  normalizeMaking,
  priceWithFormula,
  purityLabel,
} from "../lib/pricing";
import {
  TEMPLATE_BY_ID,
  VARIABLES,
  parseFormula,
  validateFormula,
} from "../lib/formula";
import {
  CLARITIES,
  COLOURS,
  MAX_DIAMOND_BANDS,
  diamondValue,
  newBand,
  parseGridText,
} from "../lib/diamonds";
import { UpgradeNotice, useShop } from "./ui";
import { UPGRADE } from "../lib/plans";

export const activeFormulaOf = (settings) =>
  settings.formulas.find((f) => f.id === settings.activeFormulaId) ||
  settings.formulas[0];

export function FormulaCard({
  settings,
  setSettings,
  prices,
  taxesIncluded,
  canCustom = true,
}) {
  const { money, currency } = useShop();
  const [newName, setNewName] = useState("");
  const [blocksOpen, setBlocksOpen] = useState(false);
  const formula = activeFormulaOf(settings);
  const template = TEMPLATE_BY_ID[formula.templateId];
  const check = validateFormula(formula.expression);
  const vatLocked = taxesIncluded === false;

  const update = (patch) => setSettings((s) => ({ ...s, ...patch }));
  const setExpression = (expression) =>
    update({
      formulas: settings.formulas.map((f) =>
        f.id === formula.id ? { ...f, expression } : f,
      ),
    });
  const choose = (id) => {
    const t = TEMPLATE_BY_ID[id];
    setSettings((s) => ({
      ...s,
      activeFormulaId: id,
      vat: t?.suggestVatBasis ? { ...s.vat, basis: t.suggestVatBasis } : s.vat,
    }));
  };
  const saveAsNew = () => {
    const id = `custom-${Date.now().toString(36)}`;
    update({
      formulas: [
        ...settings.formulas,
        {
          id,
          name: newName.trim() || "My formula",
          expression: formula.expression,
        },
      ],
      activeFormulaId: id,
    });
    setNewName("");
  };
  const remove = () =>
    update({
      formulas: settings.formulas.filter((f) => f.id !== formula.id),
      formulaAssignments: (settings.formulaAssignments || []).filter(
        (a) => a.formulaId !== formula.id,
      ),
      activeFormulaId: "classic",
    });

  // Live example: 21k (or 24k), 5 g, Default making charge after its discount.
  const exampleKey = prices.byKarat["21"]?.price > 0 ? "21" : "24";
  const exampleMaking = makingCharge(
    normalizeMaking(settings, settings.making),
    exampleKey,
    null,
  );
  const exampleVars = {
    metal_price: prices.byKarat[exampleKey]?.price || 0,
    weight: 5,
    making: exampleMaking.perGram,
    making_pct: settings.makingPct,
    wastage_pct: settings.wastagePct,
    stone_cost: 0,
    fixed_fee: settings.fixedFee,
    profit_pct: settings.profitPct,
    discount: settings.discountPerPiece,
  };
  let example = null;
  let exampleError = null;
  if (check.ok && exampleVars.metal_price > 0) {
    try {
      example = priceWithFormula(
        parseFormula(formula.expression),
        exampleVars,
        settings,
        !vatLocked,
      );
    } catch (error) {
      exampleError = error.message;
    }
  }

  return (
    <Card>
      <BlockStack gap="400">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">
            Price formula
          </Text>
          <Text as="p" tone="subdued">
            Pick a ready-made formula or write your own with the building
            blocks. Switching formulas keeps all your values.
          </Text>
        </BlockStack>

        <Select
          label="Formula"
          options={settings.formulas.map((f) => ({
            label: f.templateId ? f.name : `${f.name} (yours)`,
            value: f.id,
          }))}
          value={formula.id}
          onChange={choose}
        />
        {template && (
          <Text as="p" variant="bodySm" tone="subdued">
            {template.description}
          </Text>
        )}
        {!template && !canCustom && (
          <UpgradeNotice message={UPGRADE.formula} tone="warning" />
        )}

        <TextField
          label="Formula (before VAT, then rounded)"
          value={formula.expression}
          onChange={setExpression}
          multiline={2}
          monospaced
          autoComplete="off"
          error={check.ok ? undefined : check.error}
        />
        <InlineStack gap="200" wrap>
          {VARIABLES.map((v) => (
            <Button
              key={v.name}
              size="slim"
              onClick={() =>
                setExpression(`${formula.expression.trimEnd()} ${v.name}`)
              }
              accessibilityLabel={`Insert ${v.label}`}
            >
              {v.name}
            </Button>
          ))}
        </InlineStack>

        <InlineStack align="start">
          <Button variant="plain" onClick={() => setBlocksOpen((o) => !o)}>
            {blocksOpen
              ? "Hide what the building blocks mean"
              : "What do the building blocks mean?"}
          </Button>
        </InlineStack>
        <Collapsible open={blocksOpen} id="gpe-blocks">
          <div className="gpe-scroll">
            <table className="gpe-matrix" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>Building block</th>
                  <th>Means</th>
                  <th>Unit</th>
                </tr>
              </thead>
              <tbody>
                {VARIABLES.map((v) => (
                  <tr key={v.name}>
                    <td>
                      <code>{v.name}</code>
                    </td>
                    <td>{v.label}</td>
                    <td>{v.unit.replace("{currency}", currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Collapsible>

        <InlineStack gap="200" blockAlign="end" wrap>
          {template && formula.expression !== template.expression && (
            <Button onClick={() => setExpression(template.expression)}>
              Reset to original
            </Button>
          )}
          {!template && (
            <Button tone="critical" variant="plain" onClick={remove}>
              Delete this formula
            </Button>
          )}
          {canCustom ? (
            <div style={{ minWidth: 200 }}>
              <TextField
                label="Save a copy as"
                labelHidden
                placeholder="Name for a new formula"
                value={newName}
                onChange={setNewName}
                autoComplete="off"
                connectedRight={
                  <Button onClick={saveAsNew} disabled={!check.ok}>
                    Save as new
                  </Button>
                }
              />
            </div>
          ) : (
            <Text as="span" variant="bodySm" tone="subdued">
              Saving your own formulas is part of Starter and Pro.{" "}
              <Link url="/app/plan">See plans</Link>
            </Text>
          )}
        </InlineStack>

        <Box background="bg-surface-secondary" padding="300" borderRadius="200">
          {exampleError ? (
            <Text as="p" tone="critical">
              Example failed: {exampleError}
            </Text>
          ) : example ? (
            <Text as="p" variant="bodySm">
              Example: {purityLabel(exampleKey)}, 5 g, Default making charge{" "}
              {money.format(exampleMaking.perGram)}/g → before VAT{" "}
              {money.format(example.preVat)}
              {example.vat > 0
                ? ` + VAT ${money.format(example.vat)}`
                : ""} = <strong>{money.format(example.price)}</strong>
            </Text>
          ) : (
            <Text as="p" variant="bodySm" tone="subdued">
              The example appears when the formula is valid and a price is
              available.
            </Text>
          )}
        </Box>
      </BlockStack>
    </Card>
  );
}

const FORMULA_ASSIGN_URL =
  "/app/formula-assign?_data=routes%2Fapp.formula-assign";

/**
 * Formulas per product category (Pro). The active formula is the store default;
 * each assignment puts products on another formula by tag, collection or a manual
 * pick (which adds the tag). Counts come from the saved settings.
 */
export function FormulaAssignCard({
  settings,
  setSettings,
  saved,
  canAssign = true,
}) {
  const shopify = useAppBridge();
  const [adding, setAdding] = useState("");
  const [counts, setCounts] = useState(null);
  const [message, setMessage] = useState(null);
  const [picking, setPicking] = useState(null);
  const assignments = settings.formulaAssignments || [];
  const savedAssignments = saved?.formulaAssignments || [];
  const byId = new Map(settings.formulas.map((f) => [f.id, f]));
  const fallback = byId.get(settings.activeFormulaId) || settings.formulas[0];
  const savedKey = JSON.stringify([savedAssignments, saved?.activeFormulaId]);

  const loadCounts = useCallback(async () => {
    try {
      const res = await fetch(FORMULA_ASSIGN_URL);
      const body = await res.json().catch(() => null);
      setCounts(res.ok && body?.counts ? body : null);
    } catch {
      setCounts(null);
    }
  }, []);
  useEffect(() => {
    if (canAssign && savedAssignments.length) loadCounts();
    else setCounts(null);
    // savedKey: recount after every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey, canAssign, loadCounts]);

  const setAssignments = (fn) =>
    setSettings((s) => ({
      ...s,
      formulaAssignments: fn(s.formulaAssignments || []),
    }));
  const patch = (formulaId, p) =>
    setAssignments((list) =>
      list.map((a) => (a.formulaId === formulaId ? { ...a, ...p } : a)),
    );

  const usedTags = new Set([
    DEFAULT_FORMULA_TAG,
    ...assignments.map((a) => a.tag),
  ]);
  const options = settings.formulas.filter(
    (f) =>
      f.id !== fallback.id && !assignments.some((a) => a.formulaId === f.id),
  );
  const assign = () => {
    const f = byId.get(adding);
    if (!f) return;
    let tag = formulaTag(f.name) || formulaTag(f.id);
    for (let i = 2; usedTags.has(tag); i++)
      tag = `${formulaTag(f.name) || formulaTag(f.id)}-${i}`;
    setAssignments((list) => [
      ...list,
      { formulaId: f.id, tag, collections: [] },
    ]);
    setAdding("");
  };

  const pickCollections = async (a) => {
    setMessage(null);
    const picked = await shopify.resourcePicker({
      type: "collection",
      multiple: true,
      action: "select",
      selectionIds: a.collections.map((c) => ({ id: c.id })),
    });
    if (!picked) return;
    const elsewhere = new Map();
    for (const other of assignments)
      if (other.formulaId !== a.formulaId)
        for (const c of other.collections)
          elsewhere.set(c.id, byId.get(other.formulaId)?.name);
    const taken = picked.filter((c) => elsewhere.has(c.id));
    patch(a.formulaId, {
      collections: picked
        .filter((c) => !elsewhere.has(c.id))
        .slice(0, 20)
        .map((c) => ({ id: c.id, title: c.title })),
    });
    if (taken.length)
      setMessage({
        tone: "warning",
        text: `${taken.map((c) => `"${c.title}"`).join(", ")} already belong${taken.length === 1 ? "s" : ""} to "${elsewhere.get(taken[0].id)}". A collection can only have one formula.`,
      });
  };

  const pickProducts = async (a) => {
    setMessage(null);
    const picked = await shopify.resourcePicker({
      type: "product",
      multiple: true,
      action: "select",
      filter: { variants: false },
    });
    if (!picked?.length) return;
    setPicking(a.formulaId);
    try {
      const res = await fetch(FORMULA_ASSIGN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          formulaId: a.formulaId,
          productIds: picked.map((p) => p.id),
        }),
      });
      const body = await res.json().catch(() => null);
      if (body?.updated)
        setMessage({
          tone: body.error ? "warning" : "success",
          text: `Added ${a.tag} to ${body.updated} product${body.updated === 1 ? "" : "s"}.${body.error ? ` ${body.error}` : ""} Prices change only with Preview and Apply.`,
        });
      else
        setMessage({
          tone: "critical",
          text: body?.error || `Could not save (error ${res.status}).`,
        });
      await loadCounts();
    } catch {
      setMessage({
        tone: "critical",
        text: "Lost the connection to the app server. Please try again in a few seconds.",
      });
    } finally {
      setPicking(null);
    }
  };

  const countBadge = (id, isSaved = true) => {
    if (!isSaved) return <Badge tone="attention">Not saved yet</Badge>;
    if (!counts) return null;
    const c = counts.counts[id] || 0;
    return (
      <Badge tone={c ? "success" : undefined}>
        {`${c.toLocaleString("en-US")} product${c === 1 ? "" : "s"}`}
      </Badge>
    );
  };

  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <InlineStack gap="200" blockAlign="center">
            <Text as="h2" variant="headingMd">
              Formulas by product category
            </Text>
            {!canAssign && <Badge>Pro</Badge>}
          </InlineStack>
          <Text as="p" tone="subdued">
            Give coins, bars, rings or any other group of products their own
            formula. A product joins a formula with its tag (add it in Shopify
            or with Pick products) or by being in one of its collections. A tag
            beats a collection. A product that matches two formulas is skipped
            until you pick one with Fix on the Products page.
          </Text>
        </BlockStack>
        {!canAssign && <UpgradeNotice message={UPGRADE.assign} />}
        {message && (
          <Banner tone={message.tone} onDismiss={() => setMessage(null)}>
            <p>{message.text}</p>
          </Banner>
        )}
        {counts?.conflicts > 0 && (
          <Banner tone="warning">
            <p>
              {counts.conflicts} product{counts.conflicts === 1 ? "" : "s"}{" "}
              match more than one formula and{" "}
              {counts.conflicts === 1 ? "is" : "are"} skipped.{" "}
              <Link url="/app/products">Fix them on the Products page</Link>.
            </p>
          </Banner>
        )}

        <Box background="bg-surface-secondary" padding="300" borderRadius="200">
          <InlineStack align="space-between" blockAlign="center" gap="200">
            <BlockStack gap="050">
              <Text as="span" fontWeight="semibold">
                Store default: {fallback.name}
              </Text>
              <Text as="span" variant="bodySm" tone="subdued">
                Every product not assigned below. Tag{" "}
                <code>{DEFAULT_FORMULA_TAG}</code> keeps a product here even if
                it is in an assigned collection.
              </Text>
            </BlockStack>
            {countBadge(fallback.id)}
          </InlineStack>
        </Box>

        {assignments.map((a) => {
          const f = byId.get(a.formulaId);
          if (!f) return null;
          const isSaved = savedAssignments.some(
            (s) => s.formulaId === a.formulaId && s.tag === a.tag,
          );
          return (
            <Box
              key={a.formulaId}
              borderColor="border"
              borderWidth="025"
              padding="300"
              borderRadius="200"
            >
              <BlockStack gap="200">
                <InlineStack
                  align="space-between"
                  blockAlign="start"
                  gap="200"
                  wrap={false}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <BlockStack gap="050">
                      <Text as="span" fontWeight="semibold">
                        {f.name}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        <code>{f.expression}</code>
                      </Text>
                    </BlockStack>
                  </div>
                  {countBadge(a.formulaId, isSaved)}
                </InlineStack>
                <Text as="p" variant="bodySm">
                  Tag: <code>{a.tag}</code>
                </Text>
                <InlineStack gap="100" blockAlign="center" wrap>
                  <Text as="span" variant="bodySm">
                    Collections:
                  </Text>
                  {a.collections.length ? (
                    a.collections.map((c) => (
                      <Tag
                        key={c.id}
                        onRemove={
                          canAssign
                            ? () =>
                                patch(a.formulaId, {
                                  collections: a.collections.filter(
                                    (x) => x.id !== c.id,
                                  ),
                                })
                            : undefined
                        }
                      >
                        {c.title}
                      </Tag>
                    ))
                  ) : (
                    <Text as="span" variant="bodySm" tone="subdued">
                      none
                    </Text>
                  )}
                </InlineStack>
                <InlineStack gap="200" wrap>
                  <Button
                    size="slim"
                    onClick={() => pickCollections(a)}
                    disabled={!canAssign}
                  >
                    Choose collections
                  </Button>
                  <Button
                    size="slim"
                    onClick={() => pickProducts(a)}
                    disabled={!canAssign || !isSaved}
                    loading={picking === a.formulaId}
                  >
                    Pick products
                  </Button>
                  <Button
                    size="slim"
                    variant="plain"
                    tone="critical"
                    onClick={() =>
                      setAssignments((list) =>
                        list.filter((x) => x.formulaId !== a.formulaId),
                      )
                    }
                  >
                    Remove
                  </Button>
                </InlineStack>
                {!isSaved && canAssign && (
                  <Text as="p" variant="bodySm" tone="subdued">
                    Save the page to pick products for this formula.
                  </Text>
                )}
              </BlockStack>
            </Box>
          );
        })}

        {canAssign && options.length > 0 && (
          <InlineStack gap="200" blockAlign="end">
            <div style={{ flex: 1, maxWidth: 320 }}>
              <Select
                label="Give a formula to some products"
                options={[
                  { label: "Choose a formula…", value: "" },
                  ...options.map((f) => ({
                    label: f.templateId ? f.name : `${f.name} (yours)`,
                    value: f.id,
                  })),
                ]}
                value={adding}
                onChange={setAdding}
              />
            </div>
            <Button onClick={assign} disabled={!adding}>
              Assign
            </Button>
          </InlineStack>
        )}
        {canAssign && (
          <Text as="p" variant="bodySm" tone="subdued">
            Making groups, VAT, rounding and safety rules work the same for
            every formula. Product counts update after you save.
          </Text>
        )}
      </BlockStack>
    </Card>
  );
}

const DISCOUNT_TYPES = (currency) => [
  { label: "% off", value: "pct" },
  { label: `${currency}/g off`, value: "fixed" },
];

export function MakingChargesCard({ settings, setSettings }) {
  const { currency } = useShop();
  const [newName, setNewName] = useState("");
  const groups = settings.makingGroups || [];
  const list = PURITIES.filter((p) => settings.includeKarats.includes(p.key));

  const setDefault = (patch) =>
    setSettings((s) => ({
      ...s,
      makingDefault: { ...s.makingDefault, ...patch },
    }));
  const setGroup = (id, patch) =>
    setSettings((s) => ({
      ...s,
      makingGroups: s.makingGroups.map((g) =>
        g.id === id ? { ...g, ...patch } : g,
      ),
    }));
  const removeGroup = (id) =>
    setSettings((s) => ({
      ...s,
      makingGroups: s.makingGroups.filter((g) => g.id !== id),
    }));

  const usedTags = new Set([DEFAULT_MAKING_TAG, ...groups.map((g) => g.tag)]);
  let newTag = makingTag(newName);
  for (let i = 2; newTag && usedTags.has(newTag); i++)
    newTag = `${makingTag(newName)}-${i}`;
  const addGroup = () => {
    if (!newName.trim() || !newTag) return;
    const id = `${newTag.slice(MAKING_TAG_PREFIX.length)}-${Date.now().toString(36)}`;
    setSettings((s) => ({
      ...s,
      makingGroups: [
        ...s.makingGroups,
        {
          id,
          name: newName.trim(),
          tag: newTag,
          rates: {},
          discount: { type: "pct", value: "" },
        },
      ],
    }));
    setNewName("");
  };

  const rateField = (label, value, onChange, placeholder) => (
    <TextField
      label={label}
      labelHidden
      type="number"
      value={value === "" || value === undefined ? "" : String(value)}
      placeholder={placeholder}
      onChange={onChange}
      autoComplete="off"
    />
  );
  const discountField = (label, discount, onChange, placeholder) => (
    <InlineStack gap="100" wrap={false}>
      <div style={{ minWidth: 110 }}>
        <Select
          label={`${label} discount type`}
          labelHidden
          options={DISCOUNT_TYPES(currency)}
          value={discount?.type || "pct"}
          onChange={(type) => onChange({ ...discount, type })}
        />
      </div>
      <TextField
        label={`${label} discount`}
        labelHidden
        type="number"
        value={
          discount?.value === "" || discount?.value === undefined
            ? ""
            : String(discount.value)
        }
        placeholder={placeholder}
        onChange={(value) => onChange({ ...discount, value })}
        autoComplete="off"
      />
    </InlineStack>
  );

  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">
            Making charges
          </Text>
          <Text as="p" tone="subdued">
            Workmanship in {currency} per gram. Products use Default unless they
            have a group&apos;s tag in Shopify (for example{" "}
            <code>making:imported</code>), which you can add in Shopify or with
            Fix on the Products page. A product metafield named{" "}
            <code>making_charge</code> overrides everything for that product.
          </Text>
          <Text as="p" variant="bodySm" tone="subdued">
            The discount only lowers the making charge, never the metal value. A
            group&apos;s own discount replaces Default&apos;s. An empty box in a
            group uses Default&apos;s value.
          </Text>
        </BlockStack>
        {list.length ? (
          <div className="gpe-scroll">
            <table className="gpe-matrix">
              <thead>
                <tr>
                  <th>Purity</th>
                  <th>
                    <BlockStack gap="050">
                      <span>Default ({currency}/g)</span>
                      <Text as="span" variant="bodySm" tone="subdued">
                        No tag
                      </Text>
                    </BlockStack>
                  </th>
                  {groups.map((g) => (
                    <th key={g.id}>
                      <BlockStack gap="100">
                        <TextField
                          label="Group name"
                          labelHidden
                          value={g.name}
                          onChange={(name) => setGroup(g.id, { name })}
                          autoComplete="off"
                        />
                        <InlineStack
                          gap="100"
                          align="space-between"
                          blockAlign="center"
                          wrap={false}
                        >
                          <Text as="span" variant="bodySm" tone="subdued">
                            <code>{g.tag}</code>
                          </Text>
                          <Button
                            variant="plain"
                            tone="critical"
                            onClick={() => removeGroup(g.id)}
                            accessibilityLabel={`Remove ${g.name}`}
                          >
                            Remove
                          </Button>
                        </InlineStack>
                      </BlockStack>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map(({ key: k, label }) => (
                  <tr key={k}>
                    <td>
                      <Text as="span" fontWeight="semibold">
                        {label}
                      </Text>
                    </td>
                    <td>
                      {rateField(
                        `${label} default making charge`,
                        settings.makingDefault.rates[k],
                        (v) =>
                          setDefault({
                            rates: { ...settings.makingDefault.rates, [k]: v },
                          }),
                      )}
                    </td>
                    {groups.map((g) => (
                      <td key={g.id}>
                        {g.tiered ? (
                          <Text as="span" variant="bodySm" tone="subdued">
                            By weight tier
                          </Text>
                        ) : (
                          rateField(
                            `${label} ${g.name} making charge`,
                            g.rates?.[k],
                            (v) =>
                              setGroup(g.id, {
                                rates: { ...g.rates, [k]: v },
                              }),
                            String(settings.makingDefault.rates[k] ?? 0),
                          )
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td>
                    <Text as="span" fontWeight="semibold">
                      Discount on making
                    </Text>
                  </td>
                  <td>
                    {discountField(
                      "Default",
                      settings.makingDefault.discount,
                      (discount) => setDefault({ discount }),
                    )}
                  </td>
                  {groups.map((g) => (
                    <td key={g.id}>
                      {discountField(
                        g.name,
                        g.discount,
                        (discount) => setGroup(g.id, { discount }),
                        "Default's",
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <Text as="p" tone="subdued">
            No karats are switched on. Choose them on Metal Rates.
          </Text>
        )}
        {groups.map((g) => (
          <WeightTiers
            key={g.id}
            group={g}
            currency={currency}
            onChange={(patch) => setGroup(g.id, patch)}
          />
        ))}
        {groups.length < MAX_MAKING_GROUPS && (
          <InlineStack gap="200" blockAlign="end">
            <div style={{ flex: 1, maxWidth: 320 }}>
              <TextField
                label="New group"
                placeholder="Imported, Italian, Handmade…"
                value={newName}
                onChange={setNewName}
                helpText={
                  newTag ? (
                    <>
                      Products join it with the tag <code>{newTag}</code>
                    </>
                  ) : undefined
                }
                autoComplete="off"
              />
            </div>
            <Button onClick={addGroup} disabled={!newTag}>
              Add group
            </Button>
          </InlineStack>
        )}
        <Select
          label="Products with no making group"
          options={[
            { label: "Use the Default making charge", value: "default" },
            { label: "Skip them", value: "skip" },
          ]}
          value={settings.ungrouped}
          onChange={(ungrouped) => setSettings((s) => ({ ...s, ungrouped }))}
        />
        <Text as="p" variant="bodySm" tone="subdued">
          Only the karats you update are listed. Switch karats on or off on
          Metal Rates.
        </Text>
      </BlockStack>
    </Card>
  );
}

/**
 * "Price by weight tier" for one group (bars, coins...): the making charge per gram
 * goes down as the piece gets heavier. A tier applies from its weight up to the next.
 */
function WeightTiers({ group: g, currency, onChange }) {
  const tiers = g.tiers?.length ? g.tiers : [];
  const setTiers = (next) => onChange({ tiers: next });
  const setRow = (i, patch) =>
    setTiers(tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const toggle = (on) =>
    onChange({
      tiered: on,
      tiers: on && !tiers.length ? [{ from: 0, rate: "" }] : tiers,
    });
  return (
    <Box background="bg-surface-secondary" padding="300" borderRadius="200">
      <BlockStack gap="200">
        <Checkbox
          label={`Price ${g.name} by weight tier (bars, coins)`}
          helpText="The making charge per gram drops as the piece gets heavier. Used for every karat in this group. A piece lighter than the first tier uses the first tier."
          checked={Boolean(g.tiered)}
          onChange={toggle}
        />
        {g.tiered && (
          <BlockStack gap="200">
            <InlineStack gap="200" wrap={false}>
              <div style={{ width: 170 }}>
                <Text as="span">From weight</Text>
              </div>
              <div style={{ width: 170 }}>
                <Text as="span">Making charge</Text>
              </div>
            </InlineStack>
            {tiers.map((t, i) => (
              <InlineStack key={i} gap="200" blockAlign="center" wrap={false}>
                <div style={{ width: 170 }}>
                  <TextField
                    label={`Tier ${i + 1} from weight`}
                    labelHidden
                    type="number"
                    suffix="g and up"
                    value={t.from === "" ? "" : String(t.from)}
                    onChange={(from) => setRow(i, { from })}
                    autoComplete="off"
                  />
                </div>
                <div style={{ width: 170 }}>
                  <TextField
                    label={`Tier ${i + 1} making charge`}
                    labelHidden
                    type="number"
                    suffix={`${currency}/g`}
                    value={t.rate === "" ? "" : String(t.rate)}
                    onChange={(rate) => setRow(i, { rate })}
                    autoComplete="off"
                  />
                </div>
                <Button
                  variant="plain"
                  tone="critical"
                  onClick={() => setTiers(tiers.filter((_, j) => j !== i))}
                  accessibilityLabel={`Remove tier ${i + 1}`}
                  disabled={tiers.length <= 1}
                >
                  Remove
                </Button>
              </InlineStack>
            ))}
            <InlineStack>
              <Button
                onClick={() => {
                  const last = tiers[tiers.length - 1];
                  const nextFrom = last ? Number(last.from || 0) * 2 || 1 : 0;
                  setTiers([...tiers, { from: nextFrom, rate: "" }]);
                }}
                disabled={tiers.length >= MAX_WEIGHT_TIERS}
              >
                Add tier
              </Button>
            </InlineStack>
            <Text as="p" variant="bodySm" tone="subdued">
              Example: from 0 g = 20, from 10 g = 15, from 100 g = 10 means a
              7.5 g bar pays 20 per gram and a 250 g bar pays 10 per gram. The
              group&apos;s discount still applies to these charges.
            </Text>
          </BlockStack>
        )}
      </BlockStack>
    </Box>
  );
}

const cellInput = {
  width: "100%",
  minWidth: 52,
  boxSizing: "border-box",
  padding: "4px 6px",
  border: "1px solid var(--p-color-border)",
  borderRadius: 6,
  font: "inherit",
  fontSize: 13,
  textAlign: "right",
};

/**
 * Diamond prices: a price per carat for every colour (D-M) x clarity (IF-I3), by
 * stone size band. Products give their diamonds in metafields.
 */
export function DiamondsCard({ settings, setSettings, usdRate }) {
  const { money, currency } = useShop();
  const d = settings.diamonds || { enabled: false, currency: "USD", bands: [] };
  const [bandIdx, setBandIdx] = useState(0);
  const [newFrom, setNewFrom] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteError, setPasteError] = useState(null);
  const bands = d.bands || [];
  const idx = Math.min(bandIdx, Math.max(0, bands.length - 1));
  const band = bands[idx];
  const unit = d.currency === "store" ? currency : "USD";

  const update = (patch) =>
    setSettings((s) => ({ ...s, diamonds: { ...d, ...patch } }));
  const setBands = (next) => update({ bands: next });
  const setCell = (c, q, v) =>
    setBands(
      bands.map((b, i) =>
        i === idx
          ? {
              ...b,
              prices: { ...b.prices, [c]: { ...b.prices[c], [q]: v } },
            }
          : b,
      ),
    );
  const addBand = () => {
    const from = Number(newFrom);
    if (!(from >= 0) || newFrom === "") return;
    if (bands.some((b) => Number(b.from) === from)) return;
    const next = [...bands, newBand(from)].sort(
      (a, b) => Number(a.from) - Number(b.from),
    );
    setBands(next);
    setBandIdx(next.findIndex((b) => Number(b.from) === from));
    setNewFrom("");
  };
  const removeBand = () => {
    setBands(bands.filter((_, i) => i !== idx));
    setBandIdx(Math.max(0, idx - 1));
  };
  const fillFromPaste = () => {
    const res = parseGridText(pasteText);
    if (res.error) return setPasteError(res.error);
    setBands(
      bands.map((b, i) => (i === idx ? { ...b, prices: res.prices } : b)),
    );
    setPasteError(null);
    setPasteText("");
    setPasteOpen(false);
  };

  const formula = activeFormulaOf(settings);
  let usesStone = true;
  try {
    usesStone = parseFormula(formula.expression).variables.includes(
      "stone_cost",
    );
  } catch {
    usesStone = true;
  }

  // Live example: 10 stones, 0.5 ct in total, G / VS1.
  const example =
    d.enabled && bands.length
      ? diamondValue(
          d,
          { carat: 0.5, count: 10, colour: "G", clarity: "VS1" },
          usdRate,
        )
      : null;

  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">
            Diamond prices
          </Text>
          <Text as="p" tone="subdued">
            Price diamonds by carat weight, colour and clarity. A piece&apos;s
            diamond value = total carats × the price per carat for its stone
            size, colour and clarity. It is added through the{" "}
            <code>stone_cost</code> building block of your formula.
          </Text>
        </BlockStack>
        <Checkbox
          label="Price diamonds from this table"
          checked={d.enabled}
          onChange={(enabled) =>
            update({
              enabled,
              bands: enabled && !bands.length ? [newBand(0)] : bands,
            })
          }
        />
        {d.enabled && (
          <BlockStack gap="300">
            {!usesStone && (
              <Banner tone="warning">
                Your formula &quot;{formula.name}&quot; doesn&apos;t use{" "}
                <code>stone_cost</code>, so diamond values are not added to
                prices yet. Choose &quot;Full cost plus profit&quot; or add{" "}
                <code>+ stone_cost</code> to your formula.
              </Banner>
            )}
            <Select
              label="Prices per carat are in"
              options={[
                {
                  label: `US dollars, converted to ${currency} at the live rate`,
                  value: "USD",
                },
                { label: `${currency} (no conversion)`, value: "store" },
              ]}
              value={d.currency}
              onChange={(c) => update({ currency: c })}
              helpText={
                d.currency !== "store" && usdRate > 0 && currency !== "USD"
                  ? `Today: 1 USD = ${money.format(usdRate)}`
                  : undefined
              }
            />
            <BlockStack gap="100">
              <Text as="h3" variant="headingSm">
                Stone size bands
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Size per stone (total carats ÷ number of stones), from this size
                and up. Each band has its own price table.
              </Text>
            </BlockStack>
            <InlineStack gap="200" wrap blockAlign="center">
              {bands.map((b, i) => (
                <Button
                  key={b.from}
                  pressed={i === idx}
                  onClick={() => setBandIdx(i)}
                >
                  {`From ${Number(b.from).toFixed(2)} ct`}
                </Button>
              ))}
              {bands.length < MAX_DIAMOND_BANDS && (
                <div style={{ width: 200 }}>
                  <TextField
                    label="New band from"
                    labelHidden
                    type="number"
                    placeholder="e.g. 0.30"
                    suffix="ct"
                    value={newFrom}
                    onChange={setNewFrom}
                    autoComplete="off"
                    connectedRight={
                      <Button onClick={addBand} disabled={newFrom === ""}>
                        Add band
                      </Button>
                    }
                  />
                </div>
              )}
            </InlineStack>
            {band && (
              <BlockStack gap="200">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="p" fontWeight="semibold">
                    {`Stones from ${Number(band.from).toFixed(2)} ct${bands[idx + 1] ? ` to under ${Number(bands[idx + 1].from).toFixed(2)} ct` : " and up"}: ${unit} per carat`}
                  </Text>
                  <InlineStack gap="200">
                    <Button
                      variant="plain"
                      onClick={() => setPasteOpen((o) => !o)}
                    >
                      Paste from a spreadsheet
                    </Button>
                    {bands.length > 1 && (
                      <Button
                        variant="plain"
                        tone="critical"
                        onClick={removeBand}
                      >
                        Remove band
                      </Button>
                    )}
                  </InlineStack>
                </InlineStack>
                <Collapsible open={pasteOpen} id="diamond-paste">
                  <BlockStack gap="200">
                    <TextField
                      label="Copy the 10 × 10 prices from your sheet and paste them here"
                      helpText="Rows: colours D to M. Columns: clarities IF, VVS1, VVS2, VS1, VS2, SI1, SI2, I1, I2, I3. Header row and colour column are optional."
                      multiline={5}
                      value={pasteText}
                      onChange={setPasteText}
                      error={pasteError || undefined}
                      autoComplete="off"
                    />
                    <InlineStack>
                      <Button onClick={fillFromPaste} disabled={!pasteText}>
                        Fill this table
                      </Button>
                    </InlineStack>
                  </BlockStack>
                </Collapsible>
                <div className="gpe-scroll">
                  <table className="gpe-matrix">
                    <thead>
                      <tr>
                        <th>Colour</th>
                        {CLARITIES.map((q) => (
                          <th key={q} style={{ textAlign: "right" }}>
                            {q}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {COLOURS.map((c) => (
                        <tr key={c}>
                          <td>
                            <Text as="span" fontWeight="semibold">
                              {c}
                            </Text>
                          </td>
                          {CLARITIES.map((q) => (
                            <td key={q} style={{ padding: "2px 3px" }}>
                              <input
                                aria-label={`${c} ${q} price per carat`}
                                type="number"
                                min="0"
                                style={cellInput}
                                value={
                                  band.prices?.[c]?.[q] === "" ||
                                  band.prices?.[c]?.[q] === undefined
                                    ? ""
                                    : String(band.prices[c][q])
                                }
                                onChange={(e) => setCell(c, q, e.target.value)}
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </BlockStack>
            )}
            <Box
              background="bg-surface-secondary"
              padding="300"
              borderRadius="200"
            >
              <Text as="p" variant="bodySm">
                {example?.value !== undefined
                  ? `Example: 10 stones, 0.50 ct in total (0.05 ct each), G / VS1 → ${money.format(example.pricePerCarat)} per carat × 0.50 ct = ${money.format(example.value)}`
                  : example?.error
                    ? `Example (10 stones, 0.50 ct, G / VS1): ${example.error}.`
                    : "Fill in the table to see an example."}
              </Text>
            </Box>
            <Text as="p" variant="bodySm" tone="subdued">
              On each product, add metafields <code>diamond_carat</code> (total
              carats), <code>diamond_count</code> (number of stones, 1 if
              empty), <code>diamond_colour</code> (D to M) and{" "}
              <code>diamond_clarity</code> (IF to I3). FL is priced as IF.
              Products with a <code>stone_cost</code> metafield keep that value.
              A product with a missing grade or an empty price box is skipped,
              never guessed.
            </Text>
          </BlockStack>
        )}
      </BlockStack>
    </Card>
  );
}

export function OptionalCostsCard({ settings, set }) {
  const { currency } = useShop();
  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">
            Optional costs
          </Text>
          <Text as="p" variant="bodySm" tone="subdued">
            Shop-wide values. A product metafield with the same name (
            <code>wastage_pct</code>, <code>making_pct</code>,{" "}
            <code>fixed_fee</code>, <code>profit_pct</code>) overrides them for
            that product. Stone / diamond cost is set per product in a{" "}
            <code>stone_cost</code> metafield ({currency}, total per piece).
            Each cost is only used if your formula includes it.
          </Text>
        </BlockStack>
        <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
          <TextField
            label="Wastage"
            type="number"
            suffix="% of metal"
            value={String(settings.wastagePct)}
            onChange={(v) => set("wastagePct", v)}
            autoComplete="off"
          />
          <TextField
            label="Making charge %"
            type="number"
            suffix="% of metal value"
            value={String(settings.makingPct)}
            onChange={(v) => set("makingPct", v)}
            autoComplete="off"
          />
          <TextField
            label="Fixed fee"
            type="number"
            prefix={currency}
            suffix="per piece"
            value={String(settings.fixedFee)}
            onChange={(v) => set("fixedFee", v)}
            autoComplete="off"
          />
          <TextField
            label="Profit"
            type="number"
            suffix="%"
            value={String(settings.profitPct)}
            onChange={(v) => set("profitPct", v)}
            autoComplete="off"
          />
        </InlineGrid>
      </BlockStack>
    </Card>
  );
}

export function VatCard({ settings, set, taxesIncluded }) {
  const vatLocked = taxesIncluded === false;
  const setVat = (patch) => set("vat", { ...settings.vat, ...patch });
  return (
    <Card>
      <BlockStack gap="300">
        <Text as="h2" variant="headingMd">
          VAT
        </Text>
        {vatLocked ? (
          <Banner tone="info">
            <p>
              Your Shopify store adds tax at checkout (Settings → Taxes and
              duties → &quot;Include sales tax in product price&quot; is off).
              Adding VAT here too would charge it twice, so VAT is switched off
              in the app. Turn that Shopify setting on if your prices should
              include VAT.
            </p>
          </Banner>
        ) : taxesIncluded === null ? (
          <Banner tone="warning">
            <p>
              We couldn&apos;t read your Shopify tax setting. Only add VAT here
              if your Shopify prices include tax.
            </p>
          </Banner>
        ) : null}
        <Checkbox
          label="Add VAT to prices"
          checked={settings.vat.enabled && !vatLocked}
          disabled={vatLocked}
          onChange={(on) => setVat({ enabled: on })}
          helpText="Added after the formula, before rounding."
        />
        <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
          <TextField
            label="VAT rate"
            type="number"
            suffix="%"
            value={String(settings.vat.pct)}
            onChange={(v) => setVat({ pct: v })}
            disabled={vatLocked || !settings.vat.enabled}
            autoComplete="off"
          />
          <Select
            label="VAT is charged on"
            options={[
              { label: "The total price", value: "total" },
              { label: "Workmanship only", value: "workmanship" },
            ]}
            value={settings.vat.basis}
            onChange={(v) => setVat({ basis: v })}
            disabled={vatLocked || !settings.vat.enabled}
            helpText="Workmanship = making charge per gram × weight, plus any making charge %."
          />
        </InlineGrid>
      </BlockStack>
    </Card>
  );
}

export function RulesCard({ settings, set }) {
  const { currency } = useShop();
  return (
    <Card>
      <BlockStack gap="300">
        <Text as="h2" variant="headingMd">
          Discount and rounding
        </Text>
        <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
          <TextField
            label="Discount per piece"
            type="number"
            prefix={currency}
            value={String(settings.discountPerPiece)}
            onChange={(v) => set("discountPerPiece", v)}
            helpText="Taken off each piece once, in formulas that include discount. Separate from the making charge discounts."
            autoComplete="off"
          />
          <Select
            label="Round prices to"
            options={[
              { label: "No rounding", value: "0.01" },
              { label: `Nearest 1 ${currency}`, value: "1" },
              { label: `Nearest 5 ${currency}`, value: "5" },
              { label: `Nearest 10 ${currency}`, value: "10" },
              { label: `Nearest 50 ${currency}`, value: "50" },
              { label: `Nearest 100 ${currency}`, value: "100" },
            ]}
            value={settings.rounding}
            onChange={(v) => set("rounding", v)}
          />
        </InlineGrid>
      </BlockStack>
    </Card>
  );
}
