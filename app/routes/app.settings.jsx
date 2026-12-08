import { useCallback, useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useRouteError } from "@remix-run/react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  Checkbox,
  InlineGrid,
  InlineStack,
  Layout,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { FriendlyError } from "../components/FriendlyError";
import {
  AppPage,
  NoticeBanner,
  SaveBar,
  ShopAlerts,
  TimerLine,
  UpgradeNotice,
  usePageAction,
  useShop,
  useSettingsForm,
} from "../components/ui";
import { loadContext, pageAction } from "../lib/pages.server";
import { autoSummary } from "../lib/auto.server";
import { connectionSummary } from "../lib/stores.server";
import { canEncrypt } from "../lib/crypto.server";
import { PURITIES } from "../lib/pricing";
import { UPGRADE } from "../lib/plans";

export const meta = () => [{ title: "Settings · KaratFlow" }];
export const shouldRevalidate = ({ formMethod, defaultShouldRevalidate }) =>
  formMethod ? false : defaultShouldRevalidate;

export const loader = async ({ request }) => {
  const ctx = await loadContext(request);
  // The outside timer can only call the app when CRON_SECRET is set on the server.
  const auto = await autoSummary(
    ctx.shopDomain,
    ctx.settings,
    ctx.shopInfo.timeZone,
  );
  return json({
    ...ctx.common,
    auto,
    connections: await connectionSummary(ctx.shopDomain),
    canStoreSecrets: canEncrypt(),
    timerReady: Boolean(process.env.CRON_SECRET),
  });
};
export const action = pageAction;

const KEYS = [
  "includeKarats",
  "unknownOrigin",
  "warnChangePct",
  "maxRateJumpPct",
  "minPricePerPiece",
  "minMetalValue",
  "auto",
];

const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const t = `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
  return { label: t, value: t };
});
const MAX_TIMES = 4;

function OdooCard({ initial, canStoreSecrets, locked }) {
  const { formatDate } = useShop();
  const [connections, setConnections] = useState(initial);
  const odoo = connections.find((c) => c.kind === "odoo");
  const [form, setForm] = useState({
    url: odoo?.url || "",
    database: odoo?.database || "",
    username: odoo?.username || "",
    apiKey: "",
  });
  const [editing, setEditing] = useState(!odoo);
  const [notice, setNotice] = useState(null);
  const onResult = useCallback((d) => {
    if (d.error) return setNotice({ tone: "critical", title: d.error });
    if (d.connections) setConnections(d.connections);
    if (d.intent === "saveOdoo") {
      setEditing(false);
      setForm((f) => ({ ...f, apiKey: "" }));
      setNotice({
        tone: "success",
        title: `Connected. Odoo has ${d.test.products} products for sale (${d.test.currency || "currency unknown"}).`,
      });
    } else if (d.intent === "sync") {
      setNotice({ tone: "success", title: "Prices copied to Odoo." });
    } else if (d.intent === "remove") {
      setEditing(true);
      setNotice({ tone: "success", title: "Odoo removed." });
    }
  }, []);
  const { submit, busyIntent, busy } = usePageAction(
    "/app/connections?_data=routes%2Fapp.connections",
    onResult,
  );
  const field = (key, label, extra = {}) => (
    <TextField
      label={label}
      value={form[key]}
      onChange={(v) => setForm((f) => ({ ...f, [key]: v }))}
      autoComplete="off"
      {...extra}
    />
  );
  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <BlockStack gap="050">
            <Text as="h2" variant="headingMd">
              Odoo
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              After every price update, the same new prices are copied to Odoo
              products whose Internal Reference matches the Shopify SKU.
            </Text>
          </BlockStack>
          <Badge tone={odoo ? "success" : undefined}>
            {odoo ? "Connected" : "Not connected"}
          </Badge>
        </InlineStack>
        <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
        {locked && <UpgradeNotice message={UPGRADE.connect} />}
        {odoo && !editing && (
          <BlockStack gap="200">
            <Text as="p" variant="bodySm">
              {odoo.url} · {odoo.database} · {odoo.username}
            </Text>
            <Text
              as="p"
              variant="bodySm"
              tone={odoo.lastError ? "critical" : "subdued"}
            >
              {odoo.lastSyncAt
                ? `Last copy: ${formatDate(odoo.lastSyncAt)} · ${odoo.lastStatus}`
                : "No prices copied yet."}
              {odoo.lastError ? ` · ${odoo.lastError}` : ""}
            </Text>
            <InlineStack gap="200">
              <Button
                onClick={() => submit({ intent: "sync" })}
                loading={busyIntent === "sync"}
                disabled={busy}
              >
                Copy prices now
              </Button>
              <Button onClick={() => setEditing(true)} disabled={busy}>
                Change details
              </Button>
              <Button
                tone="critical"
                variant="plain"
                onClick={() => submit({ intent: "remove", kind: "odoo" })}
                disabled={busy}
              >
                Remove
              </Button>
            </InlineStack>
          </BlockStack>
        )}
        {editing && (
          <BlockStack gap="300">
            {!canStoreSecrets && (
              <Text as="p" variant="bodySm" tone="caution">
                The server needs an ENCRYPTION_KEY before an API key can be
                saved.
              </Text>
            )}
            <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
              {field("url", "Odoo address", {
                placeholder: "https://mycompany.odoo.com",
              })}
              {field("database", "Database name", {
                helpText: "Odoo Online: usually the part before .odoo.com",
              })}
              {field("username", "User email", {
                helpText: "The login of the user who made the API key",
              })}
              {field("apiKey", "API key", {
                type: "password",
                placeholder: odoo ? "Saved (leave empty to keep)" : "",
                helpText: "Odoo: your profile → Account Security → New API Key",
              })}
            </InlineGrid>
            <InlineStack gap="200">
              <Button
                variant="primary"
                onClick={() => submit({ intent: "saveOdoo", odoo: form })}
                loading={busyIntent === "saveOdoo"}
                disabled={busy || !canStoreSecrets}
              >
                Test and connect
              </Button>
              {odoo && (
                <Button onClick={() => setEditing(false)} disabled={busy}>
                  Cancel
                </Button>
              )}
            </InlineStack>
          </BlockStack>
        )}
      </BlockStack>
    </Card>
  );
}

function AutoCard({ settings, set, timeZone, timerReady, summary, locked }) {
  const { formatDate } = useShop();
  const auto = settings.auto;
  const setAuto = (patch) => set("auto", { ...auto, ...patch });
  const setTime = (i, v) =>
    setAuto({ times: auto.times.map((t, j) => (j === i ? v : t)) });
  const nextFree = TIME_OPTIONS.find(
    (o) => !auto.times.includes(o.value) && o.value >= "10:00",
  )?.value;
  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">
            Automatic updates
          </Text>
          <Text as="p" tone="subdued">
            Update prices to the live gold price at set times, without pressing
            Apply.
          </Text>
        </BlockStack>
        {locked && <UpgradeNotice message={UPGRADE.auto} />}
        <Checkbox
          label="Update prices automatically"
          checked={auto.enabled}
          disabled={locked && !auto.enabled}
          onChange={(on) => setAuto({ enabled: on })}
        />
        {auto.enabled && (
          <BlockStack gap="300">
            <InlineStack gap="200" blockAlign="end">
              {auto.times.map((t, i) => (
                <InlineStack key={i} gap="100" blockAlign="end" wrap={false}>
                  <Select
                    label={i === 0 ? "Times" : `Time ${i + 1}`}
                    labelHidden={i > 0}
                    options={TIME_OPTIONS}
                    value={t}
                    onChange={(v) => setTime(i, v)}
                  />
                  {auto.times.length > 1 && (
                    <Button
                      variant="plain"
                      tone="critical"
                      accessibilityLabel={`Remove ${t}`}
                      onClick={() =>
                        setAuto({ times: auto.times.filter((_, j) => j !== i) })
                      }
                    >
                      Remove
                    </Button>
                  )}
                </InlineStack>
              ))}
              {auto.times.length < MAX_TIMES && nextFree && (
                <Button
                  onClick={() => setAuto({ times: [...auto.times, nextFree] })}
                >
                  Add a time
                </Button>
              )}
            </InlineStack>
            <Text as="p" variant="bodySm" tone="subdued">
              Times are in your store&apos;s time zone ({timeZone}). If the live
              price is unavailable, that update is skipped. Changes bigger than{" "}
              {settings.warnChangePct}% are not applied: they wait for you on
              Price Updates. Every automatic update can be undone in History.
            </Text>
            {summary.enabled && (
              <BlockStack gap="050">
                <Text as="p" variant="bodySm">
                  {summary.next
                    ? `Next update: ${formatDate(summary.next)}`
                    : "No times set."}
                </Text>
                {timerReady && <TimerLine auto={summary} />}
              </BlockStack>
            )}
            {!timerReady && (
              <Text as="p" variant="bodySm" tone="caution">
                The update timer isn&apos;t set up on the server yet, so
                automatic updates won&apos;t run until it is.
              </Text>
            )}
          </BlockStack>
        )}
      </BlockStack>
    </Card>
  );
}

function Fact({ label, value, tone }) {
  return (
    <InlineStack align="space-between" blockAlign="center" gap="200">
      <Text as="span" tone="subdued">
        {label}
      </Text>
      {tone ? (
        <Badge tone={tone}>{value}</Badge>
      ) : (
        <Text as="span">{value}</Text>
      )}
    </InlineStack>
  );
}

export default function Settings() {
  const data = useLoaderData();
  const form = useSettingsForm(
    data.settings,
    KEYS,
    "/app/settings?_data=routes%2Fapp.settings",
  );
  const { settings, set } = form;
  const toggle = (k, on) =>
    set(
      "includeKarats",
      on
        ? [...new Set([...settings.includeKarats, k])]
        : settings.includeKarats.filter((x) => x !== k),
    );
  const tax = data.taxesIncluded;

  return (
    <AppPage
      shop={data.shop}
      title="Settings"
      subtitle="General options for price updates"
      primaryAction={{
        content: "Save",
        onAction: form.save,
        loading: form.saving,
        disabled: !form.dirty,
      }}
    >
      <BlockStack gap="400">
        <ShopAlerts
          live={data.live}
          settings={settings}
          shop={data.shop}
          savedCurrency={form.savedCurrency}
        />
        <NoticeBanner
          notice={form.notice}
          onDismiss={() => form.setNotice(null)}
        />
        <Layout>
          <Layout.Section>
            <BlockStack gap="400">
              <Card>
                <BlockStack gap="300">
                  <BlockStack gap="100">
                    <Text as="h2" variant="headingMd">
                      Karats to update
                    </Text>
                    <Text as="p" tone="subdued">
                      Only products with these karats or purities get new
                      prices. The others are left alone.
                    </Text>
                  </BlockStack>
                  <InlineGrid columns={{ xs: 2, sm: 3, md: 5 }} gap="200">
                    {PURITIES.map((p) => (
                      <Checkbox
                        key={p.key}
                        label={
                          p.metal === "silver" ? p.label : `Gold ${p.label}`
                        }
                        checked={settings.includeKarats.includes(p.key)}
                        onChange={(on) => toggle(p.key, on)}
                      />
                    ))}
                  </InlineGrid>
                </BlockStack>
              </Card>

              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">
                    Safety
                  </Text>
                  <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
                    <Select
                      label="Products with no origin"
                      options={[
                        { label: "Skip them", value: "skip" },
                        { label: "Treat as local", value: "local" },
                        { label: "Treat as imported", value: "imported" },
                      ]}
                      value={settings.unknownOrigin}
                      onChange={(v) => set("unknownOrigin", v)}
                      helpText="Origin picks the local or imported making charge."
                    />
                    <TextField
                      label="Warn about changes bigger than"
                      type="number"
                      suffix="%"
                      value={String(settings.warnChangePct)}
                      onChange={(v) => set("warnChangePct", v)}
                      helpText="These are highlighted in red in the preview."
                      autoComplete="off"
                    />
                    <TextField
                      label="Pause automatic updates if gold moves more than"
                      type="number"
                      suffix="% in a day"
                      value={String(settings.maxRateJumpPct)}
                      onChange={(v) => set("maxRateJumpPct", v)}
                      helpText="A sudden jump may be a wrong price feed. Nothing changes until you check. 0 = off."
                      autoComplete="off"
                    />
                    <TextField
                      label="Minimum price per piece"
                      type="number"
                      prefix={data.shop.currency}
                      value={String(settings.minPricePerPiece)}
                      onChange={(v) => set("minPricePerPiece", v)}
                      helpText="New prices below this are skipped. 0 = off."
                      autoComplete="off"
                    />
                  </InlineGrid>
                  <Checkbox
                    label="Never price a piece below its metal value"
                    helpText="Skips any new price lower than weight × price per gram, so a big discount or a formula mistake can't sell below gold cost."
                    checked={settings.minMetalValue}
                    onChange={(on) => set("minMetalValue", on)}
                  />
                </BlockStack>
              </Card>
              <AutoCard
                settings={settings}
                set={set}
                timeZone={data.shop.timeZone}
                timerReady={data.timerReady}
                summary={data.auto}
                locked={data.plan?.canAuto === false}
              />
              <SaveBar form={form} />
              <OdooCard
                initial={data.connections}
                canStoreSecrets={data.canStoreSecrets}
                locked={data.plan?.canConnect === false}
              />
            </BlockStack>
          </Layout.Section>

          <Layout.Section variant="oneThird">
            <BlockStack gap="400">
              <Card>
                <BlockStack gap="300">
                  <Text as="h2" variant="headingMd">
                    Your store
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    Read from Shopify. Change these in your Shopify admin
                    settings.
                  </Text>
                  <Fact
                    label="Currency"
                    value={
                      data.shop.currencyKnown
                        ? data.shop.currency
                        : `${data.shop.currency} (could not read)`
                    }
                  />
                  <Fact
                    label="Prices include tax"
                    value={
                      tax === true ? "Yes" : tax === false ? "No" : "Unknown"
                    }
                    tone={tax === null ? "warning" : undefined}
                  />
                  <Fact label="Time zone" value={data.shop.timeZone} />
                </BlockStack>
              </Card>

              <Card>
                <BlockStack gap="200">
                  <Text as="h2" variant="headingMd">
                    How products are matched
                  </Text>
                  <Text as="p" variant="bodySm">
                    <strong>Karat</strong>: metafield <code>karat</code>, then
                    the title, tags, product type or SKU (e.g. “21k”, “21
                    karat”, “عيار 21”).
                  </Text>
                  <Text as="p" variant="bodySm">
                    <strong>Silver</strong>: the <code>metal</code> metafield,
                    title, tags, type or SKU says “silver”, “sterling” or “فضة”,
                    or carries the 925 hallmark.
                  </Text>
                  <Text as="p" variant="bodySm">
                    <strong>Origin</strong>: metafield <code>origin</code>, then
                    title, tags or product type (“local”, “محلي”, “imported”,
                    “مستورد”).
                  </Text>
                  <Text as="p" variant="bodySm">
                    <strong>Weight</strong>: metafield <code>metal_weight</code>
                    , variant title (“5.5g”), SKU (e.g. GLD-21K-LOC-5.5),
                    product title, tags, then the shipping weight.
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    Anything set with Fix on the Products page wins over all of
                    these.
                  </Text>
                </BlockStack>
              </Card>
            </BlockStack>
          </Layout.Section>
        </Layout>
      </BlockStack>
    </AppPage>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
