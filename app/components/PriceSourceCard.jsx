// Metal Rates → Gold price source: pick where the live price comes from, enter an
// API key if the source needs one, and how often to check. "Test and use" only
// switches when the source answered with a real price.
import { useCallback, useState } from "react";
import {
  Badge,
  BlockStack,
  Button,
  Card,
  InlineGrid,
  InlineStack,
  Link,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { NoticeBanner, UpgradeNotice, usePageAction, useShop } from "./ui";
import { UPGRADE } from "../lib/plans";
import {
  PRICE_SOURCES,
  REFRESH_OPTIONS,
  SOURCE_BY_ID,
  monthlyRequests,
  refreshMinutes,
} from "../lib/priceSources";

const minutesLabel = (m) =>
  m < 60
    ? `${m} minute${m === 1 ? "" : "s"}`
    : `${m / 60} hour${m === 60 ? "" : "s"}`;

export function PriceSourceCard({ initial, live, onChanged }) {
  const { currency } = useShop();
  const [current, setCurrent] = useState({
    source: initial.settings.priceSource || "default",
    refresh: initial.settings.priceRefreshMin,
  });
  const [savedKeys, setSavedKeys] = useState(initial.savedKeys || []);
  const [draft, setDraft] = useState(current.source);
  const [refresh, setRefresh] = useState(
    String(refreshMinutes(current.source, current.refresh)),
  );
  const [apiKey, setApiKey] = useState("");
  const [notice, setNotice] = useState(null);
  const meta = SOURCE_BY_ID[draft];
  const hasKey = savedKeys.includes(draft);

  const onResult = useCallback(
    (d) => {
      if (d.error) return setNotice({ tone: "critical", title: d.error });
      if (d.savedKeys) setSavedKeys(d.savedKeys);
      if (d.settings) {
        setCurrent({
          source: d.settings.priceSource,
          refresh: d.settings.priceRefreshMin,
        });
        setDraft(d.settings.priceSource);
      }
      setApiKey("");
      const name = SOURCE_BY_ID[d.settings?.priceSource]?.name;
      if (d.intent === "use") {
        const t = d.test;
        const usd = (n) =>
          n
            ? new Intl.NumberFormat("en-US", {
                style: "currency",
                currency: "USD",
              }).format(n)
            : "—";
        const parts = t
          ? [
              t.gold24PerGram
                ? `24K ${t.gold24PerGram} ${currency}/g`
                : `gold ${usd(t.goldUsdPerOunce)}/oz`,
              t.silverPerGram
                ? `silver 999 ${t.silverPerGram} ${currency}/g`
                : t.hasSilver
                  ? `silver ${usd(t.silverUsdPerOunce)}/oz`
                  : "silver from the built-in source",
            ]
          : [];
        setNotice({
          tone: "success",
          title: `Now using ${name}.${parts.length ? ` It answered: ${parts.join(", ")}.` : ""}`,
        });
      } else {
        setNotice({
          tone: "success",
          title: `Key removed. Now using ${name}.`,
        });
      }
      onChanged();
    },
    [currency, onChanged],
  );
  const { submit, busyIntent, busy } = usePageAction(
    "/app/price-source?_data=routes%2Fapp.price-source",
    onResult,
  );

  const changed =
    draft !== current.source ||
    apiKey.trim() !== "" ||
    (draft !== "default" &&
      Number(refresh) !== refreshMinutes(current.source, current.refresh));
  const needsKeyNow =
    meta.needsKey && !meta.keyOptional && !hasKey && !apiKey.trim();
  const blockedCurrency = meta.egpOnly && currency !== "EGP";
  const working = live.priceSource && !live.priceSource.fallback && live.ok;

  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center" gap="200">
          <BlockStack gap="050">
            <Text as="h2" variant="headingMd">
              Gold price source
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              Where the live gold and silver price comes from. Now using{" "}
              {SOURCE_BY_ID[current.source]?.name}.
            </Text>
          </BlockStack>
          <Badge tone={working ? "success" : "critical"}>
            {working ? "Working" : "Not working"}
          </Badge>
        </InlineStack>
        <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />
        {initial.plan && !initial.plan.canChooseSource && (
          <UpgradeNotice message={UPGRADE.source} />
        )}
        <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
          <Select
            label="Source"
            options={PRICE_SOURCES.map((p) => ({
              label: p.name,
              value: p.id,
            }))}
            value={draft}
            onChange={(v) => {
              setDraft(v);
              setApiKey("");
              setRefresh(
                String(
                  v === current.source
                    ? refreshMinutes(v, current.refresh)
                    : SOURCE_BY_ID[v].refreshMin,
                ),
              );
            }}
          />
          {draft !== "default" && (
            <Select
              label="Check the price every"
              options={REFRESH_OPTIONS.map((m) => ({
                label:
                  minutesLabel(m) +
                  (m === meta.refreshMin ? " (suggested)" : ""),
                value: String(m),
              }))}
              value={refresh}
              onChange={setRefresh}
              helpText={
                meta.needsKey
                  ? `At most about ${monthlyRequests(draft, Number(refresh)).toLocaleString("en-US")} requests a month (fewer while the app sleeps). Check your plan's limit.`
                  : undefined
              }
            />
          )}
        </InlineGrid>
        <Text as="p" variant="bodySm" tone="subdued">
          {meta.about}{" "}
          {meta.signupUrl && (
            <Link url={meta.signupUrl} target="_blank">
              Get an API key
            </Link>
          )}
        </Text>
        {blockedCurrency && (
          <Text as="p" variant="bodySm" tone="critical">
            Your store uses {currency}, so this source can&apos;t be used.
          </Text>
        )}
        {draft === "edahab" && !blockedCurrency && (
          <Text as="p" variant="bodySm" tone="caution">
            Edahab prices already include the Egyptian market premium, so set
            the gold and silver market premium below to 0% unless you want to
            add more on top.
          </Text>
        )}
        {meta.needsKey && (
          <BlockStack gap="100">
            {!initial.canStoreSecrets && (
              <Text as="p" variant="bodySm" tone="caution">
                The server needs an ENCRYPTION_KEY before an API key can be
                saved.
              </Text>
            )}
            <TextField
              label={`${meta.short} API key${meta.keyOptional ? " (optional)" : ""}`}
              type="password"
              value={apiKey}
              onChange={setApiKey}
              placeholder={hasKey ? "Saved (leave empty to keep)" : ""}
              helpText="Stored encrypted. It is never shown again."
              autoComplete="off"
            />
          </BlockStack>
        )}
        <InlineStack gap="200" blockAlign="center">
          <Button
            variant="primary"
            onClick={() =>
              submit({
                intent: "use",
                source: draft,
                apiKey,
                refreshMin: draft === "default" ? "" : refresh,
              })
            }
            loading={busyIntent === "use"}
            disabled={busy || !changed || needsKeyNow || blockedCurrency}
          >
            {draft === "default" ? "Use this source" : "Test and use"}
          </Button>
          {meta.needsKey && hasKey && (
            <Button
              tone="critical"
              variant="plain"
              onClick={() => submit({ intent: "removeKey", source: draft })}
              disabled={busy}
            >
              Remove saved key
            </Button>
          )}
        </InlineStack>
      </BlockStack>
    </Card>
  );
}
