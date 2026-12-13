import { useEffect, useMemo, useRef, useState } from "react";
import { json } from "@remix-run/node";
import { Form, useLoaderData, useRouteError } from "@remix-run/react";
import {
  Badge,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  InlineGrid,
  InlineStack,
  Text,
  TextField,
} from "@shopify/polaris";
import { FriendlyError } from "../components/FriendlyError";
import { AppLogo, BRAND } from "../components/brand";
import {
  AppPage,
  AutoRunBanner,
  ShopAlerts,
  useLivePrice,
  useShop,
} from "../components/ui";
import { activeFormulaOf } from "../components/pricing";
import { loadContext } from "../lib/pages.server";
import { autoSummary } from "../lib/auto.server";
import { recentRates } from "../lib/goldPrice.server";
import { recentActivity, recentRuns } from "../lib/store.server";
import { connectionSummary } from "../lib/stores.server";
import {
  assignedCollectionIds,
  karatPrices,
  productOverview,
  PURITIES,
} from "../lib/pricing";
import { planSettings } from "../lib/plans";
import { VARIABLES } from "../lib/formula";

export const meta = () => [{ title: "Jewelry Evaluator" }];

export const loader = async ({ request }) => {
  const ctx = await loadContext(request);
  const [runs, history, auto, activity, connections, totals] =
    await Promise.all([
      recentRuns(ctx.shopDomain, 12),
      recentRates(90, ctx.currency),
      autoSummary(ctx.shopDomain, ctx.settings, ctx.shopInfo.timeZone),
      recentActivity(ctx.shopDomain, 5),
      connectionSummary(ctx.shopDomain),
      // Real product totals. If Shopify can't be read, the dashboard still loads.
      ctx.store
        .listProducts({
          collectionIds: assignedCollectionIds(
            planSettings(ctx.settings, ctx.plan),
          ),
        })
        .then((products) => {
          const settings = planSettings(ctx.settings, ctx.plan);
          const prices = karatPrices(ctx.live, settings);
          const o = productOverview(products, settings, prices, {
            taxesIncluded: ctx.shopInfo.taxesIncluded,
          });
          const metals = { gold: 0, silver: 0 };
          for (const i of o.items) if (i.karat) metals[i.metal]++;
          return {
            products: products.length,
            ...o.counts,
            metals,
            toChange: o.items.filter(
              (i) => i.status === "ready" && !i.unchanged,
            ).length,
          };
        })
        .catch((error) => {
          console.error("[gold-price] dashboard totals failed:", error.message);
          return null;
        }),
    ]);
  return json({
    ...ctx.common,
    runs,
    history,
    auto,
    activity,
    connections: connections.map((c) => ({
      kind: c.kind,
      name: c.name,
      enabled: c.enabled,
      lastStatus: c.lastStatus,
    })),
    totals,
  });
};

// ---------------------------------------------------------------------------
// Styles. The page is built from native Polaris cards; these few rules only
// cover the trend chart and the Jewelry Evaluator accent colours.
// ---------------------------------------------------------------------------

const DASH_STYLES = `
  .kf-dash { --blue: #3E84FF; --blue-d: #1F64D6; --coral: #FF7B87; }
  .kf-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #29845A; flex: none; }
  .kf-dot.stale { background: #E0A100; }
  .kf-dot.down { background: #C70A24; }
  .kf-num { font-variant-numeric: tabular-nums; }
  .kf-icon { flex: none; width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; background: #E5F9FF; color: var(--blue-d); }
  .kf-chart { position: relative; width: 100%; }
  .kf-chart svg { display: block; width: 100%; height: 220px; overflow: visible; cursor: crosshair; }
  .kf-chart text { font-size: 11px; fill: #616161; font-variant-numeric: tabular-nums; }
  .kf-tip { position: absolute; pointer-events: none; background: #303030; color: #fff; border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 600; white-space: nowrap; margin-top: -8px; font-variant-numeric: tabular-nums; }
  .kf-tip span { display: block; font-weight: 400; opacity: .75; }
  .kf-rate { display: flex; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid #F1F1F1; }
  .kf-rate:last-child { border-bottom: 0; }
  .kf-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 8px; vertical-align: -1px; }
  .kf-formula { background: #F7F7F7; border-radius: 8px; padding: 10px 12px; font-size: 13px; line-height: 1.5; }
  .kf-search { flex: 1 1 260px; max-width: 520px; }
  .kf-live { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .kf-live > * { min-width: 0; padding: 0 20px; border-left: 1px solid #E3E3E3; }
  .kf-live > *:first-child { padding-left: 0; border-left: 0; }
  .kf-live > *:last-child { padding-right: 0; }
  @media (max-width: 1000px) { .kf-live { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 20px; } .kf-live > *:nth-child(3) { padding-left: 0; border-left: 0; } }
  @media (max-width: 560px) { .kf-live { grid-template-columns: minmax(0, 1fr); } .kf-live > * { padding: 0; border-left: 0; } }
  .kf-big { font-size: clamp(26px, 2.6vw, 34px); font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; color: #353535; }
`;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const Icon = ({ d, size = 20, fill = false }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={fill ? "currentColor" : "none"}
    stroke={fill ? "none" : "currentColor"}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {[].concat(d).map((p) => (
      <path key={p} d={p} />
    ))}
  </svg>
);

const ICONS = {
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.3-4.3"],
  chart: ["M4 20V10", "M10 20V4", "M16 20v-7", "M22 20H2"],
  sync: [
    "M21 12a9 9 0 0 1-15.5 6.2L3 16",
    "M3 12a9 9 0 0 1 15.5-6.2L21 8",
    "M21 3v5h-5",
    "M3 21v-5h5",
  ],
  tag: [
    "M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z",
    "M7.5 7.5h.01",
  ],
  store: [
    "M3 9l1.5-5h15L21 9",
    "M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z",
    "M5 13v7h14v-7",
  ],
  bars: ["M3 17l6-6 4 4 8-8", "M14 7h7v7"],
  pulse: ["M3 12h4l3-8 4 16 3-8h4"],
  formula: [
    "M4 3h16v18H4z",
    "M8 7h8",
    "M8 12h.01",
    "M12 12h.01",
    "M16 12h.01",
    "M8 16h.01",
    "M12 16h.01",
    "M16 16h.01",
  ],
  calendar: ["M3 5h18v16H3z", "M16 3v4", "M8 3v4", "M3 10h18"],
  check: ["M5 12l5 5L20 7"],
  info: ["M12 8h.01", "M12 12v4"],
  alert: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 8v4", "M12 16h.01"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  up: ["M12 19V5", "M5 12l7-7 7 7"],
  down: ["M12 5v14", "M19 12l-7 7-7-7"],
};

/** "Today, 10:00", "Yesterday, 15:20", "Tomorrow, 10:00" or "5 Dec, 11:15" in the store time zone. */
function useFriendlyDate() {
  const { formatDate } = useShop();
  const { shop } = useLoaderData();
  return useMemo(() => {
    const tz = shop.timeZone || "UTC";
    let dayFmt;
    let timeFmt;
    try {
      dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
      timeFmt = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hour: "numeric",
        minute: "2-digit",
      });
    } catch {
      return formatDate;
    }
    const day = (d) => dayFmt.format(d);
    return (iso) => {
      if (!iso) return "—";
      const d = new Date(iso);
      const today = day(new Date());
      const dayMs = 24 * 60 * 60 * 1000;
      const label =
        day(d) === today
          ? "Today"
          : day(d) === day(new Date(Date.now() - dayMs))
            ? "Yesterday"
            : day(d) === day(new Date(Date.now() + dayMs))
              ? "Tomorrow"
              : null;
      return label ? `${label}, ${timeFmt.format(d)}` : formatDate(iso);
    };
  }, [formatDate, shop.timeZone]);
}

function liveStatus(live) {
  if (!live.ok) return "down";
  return live.gold.stale || live.fx.stale || live.fx.outdated
    ? "stale"
    : "live";
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "10:00" → "10:00 AM". */
function clock(t) {
  const [h, m] = String(t).split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** Card title with a small Jewelry Evaluator-tinted icon and an optional link on the right. */
function CardHeading({ icon, title, action }) {
  return (
    <InlineStack
      align="space-between"
      blockAlign="center"
      gap="200"
      wrap={false}
    >
      <InlineStack gap="300" blockAlign="center" wrap={false}>
        <span className="kf-icon" aria-hidden="true">
          <Icon d={ICONS[icon]} size={18} />
        </span>
        <Text as="h2" variant="headingMd">
          {title}
        </Text>
      </InlineStack>
      {action ? (
        <Button variant="plain" url={action.url}>
          {action.content}
        </Button>
      ) : null}
    </InlineStack>
  );
}

// ---------------------------------------------------------------------------
// 1. Header + search
// ---------------------------------------------------------------------------

function StatusBadge({ live }) {
  const status = liveStatus(live);
  return (
    <Badge
      tone={
        status === "live"
          ? "success"
          : status === "stale"
            ? "warning"
            : "critical"
      }
    >
      <InlineStack gap="100" blockAlign="center" wrap={false}>
        <span className={`kf-dot ${status === "live" ? "" : status}`} />
        {status === "live" ? "Live" : status === "stale" ? "Delayed" : "Offline"}
      </InlineStack>
    </Badge>
  );
}

function HeaderCard({ live, onRefresh, refreshing }) {
  const { shop } = useLoaderData();
  const [q, setQ] = useState("");
  return (
    <Card>
      <InlineStack gap="400" align="space-between" blockAlign="center">
        <InlineStack gap="300" blockAlign="center" wrap={false}>
          <AppLogo size={20} />
          <Text as="span" tone="subdued" variant="bodySm">
            {shop.name}
          </Text>
        </InlineStack>
        <div className="kf-search">
          <Form method="get" action="/app/products">
            <TextField
              label="Search products"
              labelHidden
              name="q"
              value={q}
              onChange={setQ}
              placeholder="Search products by name, SKU or tag"
              autoComplete="off"
              prefix={<Icon d={ICONS.search} size={16} />}
            />
          </Form>
        </div>
        <InlineStack gap="200" blockAlign="center">
          <StatusBadge live={live} />
          <Button url="/app/history">History</Button>
          <Button onClick={onRefresh} loading={refreshing}>
            Refresh
          </Button>
        </InlineStack>
      </InlineStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 2. Live prices: 24K, gold karats, silver, automatic updates
// ---------------------------------------------------------------------------

function LivePricesCard({ auto, live, prices, settings }) {
  const { money } = useShop();
  const friendly = useFriendlyDate();
  const included = PURITIES.filter((p) =>
    settings.includeKarats.includes(p.key),
  );
  const gold = included.filter((p) => p.metal === "gold");
  const silver = included.filter((p) => p.metal === "silver");
  const rateList = (list, empty) =>
    list.length ? (
      <div>
        {list.map((p) => {
          const price = prices.byKarat[p.key]?.price;
          return (
            <div key={p.key} className="kf-rate">
              <Text as="span">
                <span
                  className="kf-swatch"
                  style={{
                    background:
                      p.metal === "gold" ? BRAND.blue : BRAND.coral,
                  }}
                />
                {p.label}
              </Text>
              <Text as="span" fontWeight="semibold">
                <span className="kf-num">
                  {price > 0 ? money.format(price) : "—"}
                </span>
              </Text>
            </div>
          );
        })}
      </div>
    ) : (
      <Text as="p" tone="subdued">
        {empty}
      </Text>
    );
  return (
    <Card>
      <BlockStack gap="400">
        <CardHeading
          icon="tag"
          title="Live prices"
          action={{ content: "Metal rates", url: "/app/rates" }}
        />
        <div className="kf-live">
          <BlockStack gap="200">
            <Text as="span" variant="bodySm" tone="subdued">
              24K gold per gram
            </Text>
            <span className="kf-big">
              {prices.gram24 > 0 ? money.format(prices.gram24) : "—"}
            </span>
            <Text as="span" variant="bodySm" tone="subdued">
              Silver 999:{" "}
              <b className="kf-num">
                {prices.gramSilver > 0 ? money.format(prices.gramSilver) : "—"}
              </b>
            </Text>
            <Text as="span" variant="bodySm" tone="subdued">
              Store currency, premium included
              {live.priceSource?.short
                ? ` · source: ${live.priceSource.short}`
                : ""}
            </Text>
          </BlockStack>
          <BlockStack gap="100">
            <Text as="h3" variant="headingSm">
              Gold
            </Text>
            {rateList(gold, "No gold karats switched on.")}
          </BlockStack>
          <BlockStack gap="100">
            <Text as="h3" variant="headingSm">
              Silver
            </Text>
            {rateList(silver, "No silver purities switched on.")}
          </BlockStack>
          <BlockStack gap="300">
            <InlineStack gap="200" blockAlign="center">
              <Text as="h3" variant="headingSm">
                Automatic updates
              </Text>
              <Badge tone={auto.enabled ? "success" : undefined}>
                {auto.enabled ? "On" : "Off"}
              </Badge>
            </InlineStack>
            <Text as="p" tone="subdued">
              {auto.enabled
                ? `Every day at ${(auto.times || []).map(clock).join(", ")}`
                : "Prices change only when you apply them."}
            </Text>
            {auto.enabled && auto.next ? (
              <Text as="p">
                Next update: <b>{friendly(auto.next)}</b>
              </Text>
            ) : null}
            {auto.enabled && auto.timerStale ? (
              <Text as="p" tone="caution">
                The update timer hasn&apos;t called in for a while, so
                automatic updates may not run.
              </Text>
            ) : null}
            <InlineStack gap="200">
              <Button variant="primary" url="/app/updates">
                Update prices now
              </Button>
              <Button url="/app/settings">
                {auto.enabled ? "Schedule" : "Turn on"}
              </Button>
            </InlineStack>
          </BlockStack>
        </div>
      </BlockStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 3. Small status cards
// ---------------------------------------------------------------------------

function StatCard({ icon, title, value, children, action }) {
  return (
    <Card>
      <BlockStack gap="300">
        <CardHeading icon={icon} title={title} action={action} />
        <Text as="p" variant="headingLg">
          <span className="kf-num">{value}</span>
        </Text>
        {children}
      </BlockStack>
    </Card>
  );
}

function LastUpdateCard({ runs }) {
  const friendly = useFriendlyDate();
  const last = runs.find((r) => r.kind === "apply" || r.kind === "auto");
  return (
    <StatCard
      icon="calendar"
      title="Last update"
      value={last ? friendly(last.createdAt) : "Never"}
      action={{ content: "History", url: "/app/history" }}
    >
      {!last ? (
        <Text as="p" tone="subdued">
          No prices have been updated yet.
        </Text>
      ) : (
        <InlineStack gap="200" blockAlign="center">
          {last.undone ? (
            <Badge>Undone</Badge>
          ) : last.failedCount ? (
            <Badge tone="critical">{`${last.failedCount} failed`}</Badge>
          ) : (
            <Badge tone="success">Success</Badge>
          )}
          <Text as="span" tone="subdued">
            {plural(last.updatedCount || 0, "price")} changed ·{" "}
            {last.kind === "auto" ? "automatic" : "manual"}
          </Text>
        </InlineStack>
      )}
    </StatCard>
  );
}

function ProductsCard({ totals }) {
  return (
    <StatCard
      icon="chart"
      title="Total products"
      value={totals ? totals.products : "—"}
      action={{ content: "Products", url: "/app/products" }}
    >
      {totals ? (
        <InlineStack gap="200" blockAlign="center">
          <Badge tone="success">{`${totals.ready} ready`}</Badge>
          {totals.skipped ? (
            <Badge tone="warning">{`${totals.skipped} to fix`}</Badge>
          ) : null}
          <Text as="span" tone="subdued">
            {totals.metals.gold} gold · {totals.metals.silver} silver
          </Text>
        </InlineStack>
      ) : (
        <Text as="p" tone="subdued">
          Couldn&apos;t load products from Shopify. Try Refresh.
        </Text>
      )}
    </StatCard>
  );
}

function StoresCard({ connections }) {
  const others = connections.filter((c) => c.enabled !== false);
  return (
    <StatCard
      icon="store"
      title="Connected stores"
      value={plural(1 + others.length, "store")}
      action={{
        content: others.length ? "Manage" : "Connect",
        url: "/app/settings",
      }}
    >
      <InlineStack gap="200">
        <Badge tone="success">Shopify</Badge>
        {others.map((c) => (
          <Badge
            key={c.name}
            tone={/fail|error/i.test(c.lastStatus || "") ? "critical" : "info"}
          >
            {c.name}
          </Badge>
        ))}
        {!others.length ? (
          <Text as="span" tone="subdued">
            Connect Odoo to copy prices by SKU.
          </Text>
        ) : null}
      </InlineStack>
    </StatCard>
  );
}

function PendingCard({ auto, totals }) {
  const latest = auto.latest;
  const waiting =
    latest &&
    latest.status === "held" &&
    !(auto.lastManualAt && auto.lastManualAt > latest.slot)
      ? latest.heldCount || 0
      : 0;
  return (
    <StatCard
      icon="alert"
      title="Pending approvals"
      value={waiting ? plural(waiting, "price") : "Nothing waiting"}
      action={{ content: "Review", url: "/app/updates" }}
    >
      <Text as="p" tone="subdued">
        {waiting
          ? "Big changes held by your safety rules. Check and apply them on Price Updates."
          : totals?.toChange
            ? `${plural(totals.toChange, "product")} would change at today's rate.`
            : "All prices match today's rate."}
      </Text>
    </StatCard>
  );
}

// ---------------------------------------------------------------------------
// 4. Recent activity + price trends
// ---------------------------------------------------------------------------

const ACTIVITY = {
  apply: "Prices updated",
  auto: "Automatic update",
  undo: "Update undone",
  restore: "Price restored",
  settings: "Settings changed",
  fix: "Product fixed",
  sync: "Copied to other store",
  connection: "Connected stores",
};

function ActivityCard({ activity }) {
  const friendly = useFriendlyDate();
  return (
    <Card>
      <BlockStack gap="300">
        <CardHeading
          icon="pulse"
          title="Recent activity"
          action={{ content: "View all", url: "/app/history" }}
        />
        {!activity.length ? (
          <Text as="p" tone="subdued">
            Nothing yet. Price updates, settings changes and fixes will show
            here.
          </Text>
        ) : (
          <BlockStack gap="0">
            {activity.map((a, i) => {
              const bad = /fail|problem|error/i.test(a.summary);
              return (
                <Box
                  key={a.id}
                  paddingBlock="200"
                  borderBlockStartWidth={i ? "025" : "0"}
                  borderColor="border-secondary"
                >
                  <InlineStack
                    align="space-between"
                    gap="200"
                    blockAlign="start"
                    wrap={false}
                  >
                    <BlockStack gap="050">
                      <Text as="span" fontWeight="semibold">
                        {ACTIVITY[a.action] || a.action}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {a.summary}
                      </Text>
                    </BlockStack>
                    <BlockStack gap="100" inlineAlign="end">
                      <Text as="span" variant="bodySm" tone="subdued">
                        <span style={{ whiteSpace: "nowrap" }}>
                          {friendly(a.createdAt)}
                        </span>
                      </Text>
                      {bad ? <Badge tone="critical">Check</Badge> : null}
                    </BlockStack>
                  </InlineStack>
                </Box>
              );
            })}
          </BlockStack>
        )}
      </BlockStack>
    </Card>
  );
}

const RANGES = [
  { id: 7, label: "7D" },
  { id: 30, label: "30D" },
  { id: 90, label: "90D" },
];

function TrendCard({ history, prices }) {
  const { money, money0 } = useShop();
  const [metal, setMetal] = useState("gold");
  const [range, setRange] = useState(30);
  const [hover, setHover] = useState(null);
  const color = metal === "gold" ? BRAND.blue : BRAND.coral;
  // Oldest first, price per gram of the pure metal (no premium) in the store currency.
  const points = useMemo(
    () =>
      [...(history || [])]
        .filter((h) => h[metal] > 0)
        .slice(0, range)
        .reverse(),
    [history, range, metal],
  );
  const first = points[0]?.[metal];
  const last = points[points.length - 1]?.[metal];
  const change = points.length > 1 ? ((last - first) / first) * 100 : null;
  // Draw at the real width so the labels never stretch on wide screens.
  const box = useRef(null);
  const [W, setW] = useState(560);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      if (w > 0) setW(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length]);
  const H = 220;
  const pad = { l: 64, r: 12, t: 12, b: 26 };
  const values = points.map((p) => p[metal]);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const spread = rawMax - rawMin || rawMax * 0.01 || 1;
  const min = rawMin - spread * 0.15;
  const max = rawMax + spread * 0.15;
  const x = (i) =>
    pad.l +
    (points.length > 1 ? (i / (points.length - 1)) * (W - pad.l - pad.r) : 0);
  const y = (v) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const line = points
    .map(
      (p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[metal]).toFixed(1)}`,
    )
    .join(" ");
  const ticks = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3);
  // About one date label per 90px, so they never overlap on a phone.
  const labelEvery = Math.max(
    1,
    Math.ceil(points.length / Math.max(2, Math.floor(W / 90))),
  );
  const dayLabel = (day) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const shown = hover ?? points.length - 1;
  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(
      ((px - pad.l) / (W - pad.l - pad.r)) * (points.length - 1),
    );
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };
  const nowPrice = metal === "gold" ? prices.gram24 : prices.gramSilver;
  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center" gap="200">
          <CardHeading icon="bars" title="Gold & silver price trends" />
          <InlineStack gap="200">
            <ButtonGroup variant="segmented">
              {["gold", "silver"].map((m) => (
                <Button
                  key={m}
                  size="slim"
                  pressed={metal === m}
                  onClick={() => {
                    setMetal(m);
                    setHover(null);
                  }}
                >
                  {m === "gold" ? "Gold" : "Silver"}
                </Button>
              ))}
            </ButtonGroup>
            <ButtonGroup variant="segmented">
              {RANGES.map((r) => (
                <Button
                  key={r.id}
                  size="slim"
                  pressed={range === r.id}
                  onClick={() => {
                    setRange(r.id);
                    setHover(null);
                  }}
                >
                  {r.label}
                </Button>
              ))}
            </ButtonGroup>
          </InlineStack>
        </InlineStack>
        <InlineStack gap="200" blockAlign="baseline">
          <Text as="span" variant="headingLg">
            <span className="kf-num">
              {nowPrice > 0 ? money.format(nowPrice) : "—"}
            </span>
          </Text>
          {change !== null && (
            <Text as="span" tone={change >= 0 ? "success" : "critical"}>
              {change >= 0 ? "↑ +" : "↓ "}
              {change.toFixed(1)}%
            </Text>
          )}
          <Text as="span" variant="bodySm" tone="subdued">
            {metal === "gold" ? "24K" : "Silver 999"} per gram, live
          </Text>
        </InlineStack>
        {points.length < 2 ? (
          <Text as="p" tone="subdued">
            The chart fills in as Jewelry Evaluator saves one price a day. Check back
            tomorrow.
          </Text>
        ) : (
          <div className="kf-chart" ref={box}>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
              role="img"
              aria-label={`${metal} per gram over the last ${points.length} days`}
            >
              <defs>
                <linearGradient id="kf-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={color} stopOpacity=".28" />
                  <stop offset="1" stopColor={color} stopOpacity="0" />
                </linearGradient>
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line
                    x1={pad.l}
                    x2={W - pad.r}
                    y1={y(t)}
                    y2={y(t)}
                    stroke="#EBEBEB"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text x={pad.l - 8} y={y(t) + 4} textAnchor="end">
                    {money0.format(t)}
                  </text>
                </g>
              ))}
              <path
                d={`${line} L${x(points.length - 1)},${H - pad.b} L${x(0)},${H - pad.b} Z`}
                fill="url(#kf-area)"
              />
              <path
                d={line}
                fill="none"
                stroke={color}
                strokeWidth="2.5"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx={x(shown)}
                cy={y(points[shown][metal])}
                r="5"
                fill={color}
                stroke="#fff"
                strokeWidth="2"
              />
              {points.map((p, i) =>
                (i % labelEvery === 0 &&
                  points.length - 1 - i >= labelEvery / 2) ||
                i === points.length - 1 ? (
                  <text
                    key={`l${p.day}`}
                    x={x(i)}
                    y={H - 6}
                    textAnchor={
                      i === 0
                        ? "start"
                        : i === points.length - 1
                          ? "end"
                          : "middle"
                    }
                  >
                    {dayLabel(p.day)}
                  </text>
                ) : null,
              )}
            </svg>
            {hover !== null && (
              <div
                className="kf-tip"
                style={{
                  left: `${(x(shown) / W) * 100}%`,
                  top: `${((y(points[shown][metal]) - 10) / H) * 100}%`,
                  transform: `translate(${shown > points.length * 0.75 ? "-100%" : shown < points.length * 0.25 ? "0" : "-50%"}, -100%)`,
                }}
              >
                {money.format(points[shown][metal])}
                <span>{dayLabel(points[shown].day)}</span>
              </div>
            )}
          </div>
        )}
      </BlockStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 5. Active pricing formula + quick actions
// ---------------------------------------------------------------------------

const LABELS = Object.fromEntries(VARIABLES.map((v) => [v.name, v.label]));

/** "metal_price * weight + making * weight" → "Metal price × Weight + Making charge × Weight". */
function readable(expression) {
  return String(expression || "")
    .replace(/[a-z_]+/g, (w) => LABELS[w] || w)
    .replace(/\*/g, "×")
    .replace(/\s*\/\s*100/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function FormulaCard({ settings }) {
  const active = activeFormulaOf(settings);
  const byCategory = (settings.formulaAssignments || []).length;
  return (
    <Card>
      <BlockStack gap="300">
        <CardHeading
          icon="formula"
          title="Active pricing formula"
          action={{ content: "Edit", url: "/app/pricing" }}
        />
        <InlineStack gap="200" blockAlign="center">
          <Text as="span" variant="headingSm">
            {active?.name || "No formula"}
          </Text>
          <Badge tone="success">Active</Badge>
        </InlineStack>
        <div className="kf-formula">{readable(active?.expression)}</div>
        <InlineStack gap="200">
          {settings.vat?.enabled ? (
            <Badge>{`+${settings.vat.pct}% VAT on ${settings.vat.basis === "workmanship" ? "workmanship" : "the total"}`}</Badge>
          ) : null}
          {byCategory ? (
            <Badge tone="info">{`${plural(byCategory, "category formula")}`}</Badge>
          ) : null}
        </InlineStack>
      </BlockStack>
    </Card>
  );
}

const QUICK = [
  { label: "Preview and update prices", url: "/app/updates" },
  { label: "Fix skipped products", url: "/app/products" },
  { label: "Change metal rates", url: "/app/rates" },
  { label: "Edit making charges", url: "/app/charges" },
  { label: "Price history and undo", url: "/app/history" },
  { label: "Settings", url: "/app/settings" },
];

function QuickActionsCard() {
  return (
    <Card>
      <BlockStack gap="300">
        <CardHeading icon="arrow" title="Quick actions" />
        <InlineGrid columns={1} gap="200">
          {QUICK.map((a) => (
            <Button key={a.url} url={a.url} textAlign="start" fullWidth>
              {a.label}
            </Button>
          ))}
        </InlineGrid>
      </BlockStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Dashboard() {
  const data = useLoaderData();
  const { settings, totals, runs } = data;
  const { live, refresh, refreshing } = useLivePrice(data.live);
  const prices = useMemo(() => karatPrices(live, settings), [live, settings]);

  return (
    <AppPage shop={data.shop} title="Dashboard" hideHeader>
      <style dangerouslySetInnerHTML={{ __html: DASH_STYLES }} />
      <div className="kf-dash">
        <BlockStack gap="400">
          <HeaderCard
            live={live}
            onRefresh={refresh}
            refreshing={refreshing}
          />
          <ShopAlerts live={live} settings={settings} shop={data.shop} />
          <AutoRunBanner
            autoRun={data.auto.latest}
            lastManualAt={data.auto.lastManualAt}
            reviewAction={{
              content: "Go to Price Updates",
              url: "/app/updates",
            }}
          />
          <LivePricesCard
            auto={data.auto}
            live={live}
            prices={prices}
            settings={settings}
          />
          <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
            <LastUpdateCard runs={runs} />
            <ProductsCard totals={totals} />
            <PendingCard auto={data.auto} totals={totals} />
            <StoresCard connections={data.connections} />
          </InlineGrid>
          <InlineGrid
            columns={{ xs: 1, md: ["twoThirds", "oneThird"] }}
            gap="400"
          >
            <TrendCard history={data.history} prices={prices} />
            <ActivityCard activity={data.activity} />
          </InlineGrid>
          <InlineGrid
            columns={{ xs: 1, md: ["twoThirds", "oneThird"] }}
            gap="400"
          >
            <FormulaCard settings={settings} />
            <QuickActionsCard />
          </InlineGrid>
        </BlockStack>
      </div>
    </AppPage>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
