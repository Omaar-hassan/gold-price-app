import { useEffect, useMemo, useRef, useState } from "react";
import { json } from "@remix-run/node";
import { Form, Link, useLoaderData, useRouteError } from "@remix-run/react";
import { BlockStack } from "@shopify/polaris";
import { FriendlyError } from "../components/FriendlyError";
import { KaratMark, KaratLogo } from "../components/brand";
import {
  AppPage,
  AutoRunBanner,
  ShopAlerts,
  usd,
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

export const meta = () => [{ title: "KaratFlow" }];

export const loader = async ({ request }) => {
  const ctx = await loadContext(request);
  const [runs, history, auto, activity, connections, totals] =
    await Promise.all([
      recentRuns(ctx.shopDomain, 12),
      recentRates(90, ctx.currency),
      autoSummary(ctx.shopDomain, ctx.settings, ctx.shopInfo.timeZone),
      recentActivity(ctx.shopDomain, 4),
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
// Styles (KaratFlow palette). Raw HTML, like the shared styles in ui.jsx.
// ---------------------------------------------------------------------------

const DASH_STYLES = `
  .kf { --mid: #171A20; --champ: #C5A46D; --champ-d: #7A5C2A; --ivory: #F5F2EB; --sage: #87938A; --sage-d: #5E6A61; --line: #E9E3D6; color: var(--mid); }
  .kf a { color: inherit; }
  .kf-top { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .kf-search { flex: 1 1 260px; max-width: 420px; display: flex; align-items: center; gap: 10px; background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 0 14px; height: 42px; box-shadow: 0 1px 2px rgba(23,26,32,.04); }
  .kf-search input { border: 0; outline: 0; background: transparent; flex: 1; font: inherit; font-size: 14px; color: var(--mid); min-width: 0; }
  .kf-search:focus-within { border-color: var(--champ); box-shadow: 0 0 0 3px rgba(197,164,109,.2); }
  .kf-spacer { flex: 1; }
  .kf-pill { display: inline-flex; align-items: center; gap: 8px; background: #fff; border: 1px solid var(--line); border-radius: 12px; padding: 0 14px; height: 42px; font-weight: 600; font-size: 14px; white-space: nowrap; }
  .kf-pill .kf-dot { width: 8px; height: 8px; border-radius: 50%; background: #3BA55C; }
  .kf-pill .kf-dot.stale { background: #E0A100; }
  .kf-pill .kf-dot.down { background: #D9534F; }
  .kf-pill button { all: unset; cursor: pointer; color: var(--champ-d); font-weight: 600; }
  .kf-pill button:focus-visible { outline: 2px solid var(--champ); border-radius: 4px; }

  .kf-hero { position: relative; overflow: hidden; background: radial-gradient(90% 160% at 100% 0%, rgba(197,164,109,.32) 0%, rgba(197,164,109,0) 60%), var(--mid); color: #fff; border-radius: 20px; padding: 28px 32px; display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 200px; gap: 28px; align-items: center; }
  .kf-hero h2 { font-size: 24px; line-height: 1.2; font-weight: 700; margin: 0 0 8px; letter-spacing: -0.01em; }
  .kf-hero p { margin: 0; color: rgba(255,255,255,.78); font-size: 14px; line-height: 1.5; }
  .kf-hero-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 18px; align-items: center; }
  .kf-chip { display: inline-flex; align-items: center; gap: 8px; border: 1px solid rgba(197,164,109,.7); color: #F1E3C6; border-radius: 999px; padding: 7px 14px; font-size: 13px; font-weight: 600; }
  .kf-btn { display: inline-flex; align-items: center; gap: 8px; border-radius: 999px; padding: 9px 18px; font-size: 14px; font-weight: 650; text-decoration: none; border: 0; cursor: pointer; font-family: inherit; }
  .kf-btn.gold { background: var(--champ); color: var(--mid) !important; }
  .kf-btn.gold:hover { background: #D3B57F; }
  .kf-btn.ghost { background: rgba(255,255,255,.08); color: #fff !important; }
  .kf-btn.ghost:hover { background: rgba(255,255,255,.14); }
  .kf-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .kf-live { border-left: 1px solid rgba(255,255,255,.12); padding-left: 28px; }
  .kf-live-label { font-size: 12px; letter-spacing: .06em; text-transform: uppercase; color: rgba(255,255,255,.6); display: flex; align-items: center; gap: 8px; }
  .kf-live-price { font-size: clamp(26px, 3vw, 34px); font-weight: 700; margin: 6px 0 4px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .kf-live-sub { font-size: 13px; line-height: 1.6; color: rgba(255,255,255,.65); font-variant-numeric: tabular-nums; }
  .kf-live-dot { width: 8px; height: 8px; border-radius: 50%; background: #6EE7A0; box-shadow: 0 0 0 0 rgba(110,231,160,.7); animation: kf-pulse 2s infinite; }
  .kf-live-dot.stale { background: #F5C451; animation: none; }
  .kf-live-dot.down { background: #F08A80; animation: none; }
  @keyframes kf-pulse { 0% { box-shadow: 0 0 0 0 rgba(110,231,160,.7); } 70% { box-shadow: 0 0 0 8px rgba(110,231,160,0); } 100% { box-shadow: 0 0 0 0 rgba(110,231,160,0); } }
  .kf-hero-art { display: flex; justify-content: center; align-items: center; filter: drop-shadow(0 10px 30px rgba(197,164,109,.35)); }
  @media (max-width: 960px) { .kf-hero { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .kf-hero-art { display: none; } }
  @media (max-width: 620px) { .kf-hero { grid-template-columns: minmax(0, 1fr); padding: 22px; } .kf-live { border-left: 0; padding-left: 0; border-top: 1px solid rgba(255,255,255,.12); padding-top: 18px; } }

  .kf-card { background: #fff; border: 1px solid var(--line); border-radius: 18px; padding: 20px; box-shadow: 0 1px 2px rgba(23,26,32,.04), 0 6px 18px -10px rgba(23,26,32,.10); min-width: 0; }
  .kf-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
  @media (max-width: 1000px) { .kf-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 480px) { .kf-stats { grid-template-columns: minmax(0, 1fr); } }
  .kf-stat { display: flex; gap: 14px; align-items: flex-start; text-decoration: none; position: relative; overflow: hidden; transition: border-color .15s, transform .15s; }
  .kf-stat:hover { border-color: var(--champ); transform: translateY(-1px); }
  .kf-stat:focus-visible { outline: 2px solid var(--champ); outline-offset: 2px; }
  .kf-icon { flex: none; width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; background: radial-gradient(circle at 30% 25%, #F3E6C9 0%, #DCC394 55%, #C5A46D 100%); color: var(--mid); box-shadow: inset 0 -2px 4px rgba(122,92,42,.25); }
  .kf-icon.small { width: 34px; height: 34px; }
  .kf-stat-body { min-width: 0; flex: 1; position: relative; z-index: 1; }
  .kf-stat-label { font-size: 13px; color: #5B5F68; }
  .kf-stat-value { font-size: 20px; line-height: 1.25; font-weight: 700; margin: 4px 0 6px; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
  .kf-stat-help { font-size: 13px; display: flex; align-items: center; gap: 6px; color: #5B5F68; flex-wrap: wrap; }
  .kf-good { color: #2E7D4F; font-weight: 600; }
  .kf-warn { color: #9A6A00; font-weight: 600; }
  .kf-bad { color: #B42318; font-weight: 600; }
  .kf-stat-spark { display: block; width: 100%; height: 30px; margin-top: 8px; pointer-events: none; }

  .kf-row { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 16px; }
  @media (max-width: 900px) { .kf-row { grid-template-columns: minmax(0, 1fr); } }
  .kf-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
  .kf-title { display: flex; align-items: center; gap: 10px; font-size: 16px; font-weight: 700; margin: 0; }
  .kf-title svg { color: var(--champ-d); }
  .kf-more { font-size: 13px; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 4px; color: var(--mid) !important; }
  .kf-more:hover { color: var(--champ-d) !important; }

  .kf-tabs { display: inline-flex; gap: 4px; background: var(--ivory); padding: 3px; border-radius: 999px; }
  .kf-tabs button { border: 0; background: transparent; padding: 5px 12px; border-radius: 999px; font: inherit; font-size: 12px; font-weight: 650; color: #5B5F68; cursor: pointer; }
  .kf-tabs button[aria-pressed="true"] { background: var(--mid); color: #fff; }
  .kf-tabs button:focus-visible { outline: 2px solid var(--champ); }
  .kf-big { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 4px; }
  .kf-big strong { font-size: 30px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .kf-big small { font-size: 13px; color: #5B5F68; }
  .kf-chart { position: relative; }
  .kf-chart svg { width: 100%; height: 240px; display: block; overflow: visible; }
  .kf-chart text { font-size: 11px; fill: #6B6F78; font-family: inherit; }
  .kf-tip { position: absolute; transform: translate(-50%, -100%); background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 6px 10px; font-size: 12px; font-weight: 650; white-space: nowrap; box-shadow: 0 6px 16px -6px rgba(23,26,32,.25); pointer-events: none; font-variant-numeric: tabular-nums; }
  .kf-tip span { display: block; font-weight: 450; color: #6B6F78; font-size: 11px; }
  .kf-empty { padding: 40px 12px; text-align: center; color: #6B6F78; font-size: 14px; background: var(--ivory); border-radius: 12px; }
  .kf-karats { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line); }
  .kf-karat { display: inline-flex; align-items: baseline; gap: 6px; background: var(--ivory); border-radius: 10px; padding: 6px 10px; font-size: 13px; font-variant-numeric: tabular-nums; }
  .kf-karat b { color: var(--champ-d); font-weight: 700; }
  .kf-karat.silver b { color: var(--sage-d); }

  .kf-timeline { list-style: none; margin: 0; padding: 0; }
  .kf-timeline li { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 12px; position: relative; padding-bottom: 18px; }
  .kf-timeline li:last-child { padding-bottom: 0; }
  .kf-timeline li:not(:last-child)::before { content: ""; position: absolute; left: 13px; top: 30px; bottom: 2px; border-left: 2px dotted #D9CFBC; }
  .kf-tl-dot { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: #EEF0EE; color: var(--sage-d); }
  .kf-tl-dot.gold { background: radial-gradient(circle at 30% 25%, #F3E6C9 0%, #C5A46D 100%); color: var(--mid); }
  .kf-tl-dot.bad { background: #FDECEA; color: #B42318; }
  .kf-tl-title { font-size: 14px; font-weight: 600; line-height: 1.35; }
  .kf-tl-sub { font-size: 12px; color: #6B6F78; margin-top: 2px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .kf-tag { align-self: start; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 8px; white-space: nowrap; background: #FBF4E6; color: var(--champ-d); }
  .kf-tag.green { background: #E8F5EC; color: #2E7D4F; }
  .kf-tag.sage { background: #EEF0EE; color: var(--sage-d); }
  .kf-tag.red { background: #FDECEA; color: #B42318; }

  .kf-formulas { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
  @media (max-width: 620px) { .kf-formulas { grid-template-columns: minmax(0, 1fr); } }
  .kf-formula { border: 1px solid var(--line); background: #FAF8F3; border-radius: 14px; padding: 14px; text-decoration: none; display: block; min-width: 0; transition: border-color .15s; }
  .kf-formula:hover { border-color: var(--champ); }
  .kf-formula.active { background: #FBF4E6; border-color: #E2C990; }
  .kf-formula-head { display: flex; align-items: center; gap: 8px; justify-content: space-between; margin-bottom: 6px; }
  .kf-formula-name { font-weight: 700; font-size: 14px; display: flex; align-items: center; gap: 8px; min-width: 0; }
  .kf-formula-name span { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 1.3; }
  .kf-formula-expr { font-size: 13px; color: #4A4E57; line-height: 1.45; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
  .kf-check { flex: none; width: 20px; height: 20px; border-radius: 50%; background: var(--champ); color: var(--mid); display: grid; place-items: center; }

  .kf-promo { position: relative; overflow: hidden; background: radial-gradient(80% 140% at 100% 100%, rgba(197,164,109,.35) 0%, rgba(197,164,109,0) 60%), var(--mid); color: #fff; border-radius: 18px; padding: 22px 24px; display: flex; gap: 18px; align-items: flex-start; }
  .kf-promo h3 { margin: 0 0 6px; font-size: 17px; font-weight: 700; }
  .kf-promo p { margin: 0 0 16px; color: rgba(255,255,255,.75); font-size: 13px; line-height: 1.5; }
  .kf-promo-art { position: absolute; right: -40px; bottom: -48px; opacity: .10; pointer-events: none; }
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
  alert: ["M12 8v4", "M12 16h.01"],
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

/** Small area sparkline in the corner of a stat card. */
function MiniSpark({ values }) {
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length < 2) return null;
  const w = 120;
  const h = 44;
  const min = Math.min(...pts);
  const span = Math.max(...pts) - min || 1;
  const xy = pts.map((v, i) => [
    (i / (pts.length - 1)) * w,
    h - 6 - ((v - min) / span) * (h - 14),
  ]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
  return (
    <svg
      className="kf-stat-spark"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="kf-spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#C5A46D" stopOpacity=".35" />
          <stop offset="1" stopColor="#C5A46D" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#kf-spark-fill)" />
      <path
        d={line}
        fill="none"
        stroke="#C5A46D"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function TopBar({ live, onRefresh, refreshing }) {
  const { shop } = useLoaderData();
  const status = liveStatus(live);
  return (
    <div className="kf-top">
      <KaratLogo size={22} />
      <Form method="get" action="/app/products" className="kf-search">
        <Icon d={ICONS.search} size={18} />
        <input
          type="search"
          name="q"
          placeholder="Search products…"
          aria-label="Search products"
        />
      </Form>
      <span className="kf-spacer" />
      <span className="kf-pill">
        <span className={`kf-dot ${status === "live" ? "" : status}`} />
        {status === "live"
          ? "Live prices"
          : status === "stale"
            ? "Prices delayed"
            : "Prices offline"}
        <button type="button" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </span>
      <span className="kf-pill" title="Your Shopify store">
        <ShopifyBag />
        {shop.name}
      </span>
    </div>
  );
}

const ShopifyBag = () => (
  <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true">
    <path
      d="M3 5h10l1.2 11.2a1 1 0 0 1-1 1.1H2.8a1 1 0 0 1-1-1.1L3 5z"
      fill="#95BF47"
    />
    <path
      d="M5.5 7V4.5a2.5 2.5 0 0 1 5 0V7"
      fill="none"
      stroke="#5E8E3E"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

function Hero({ auto, live, prices }) {
  const { money } = useShop();
  const friendly = useFriendlyDate();
  const status = liveStatus(live);
  const times = auto.times || [];
  const timesText = times.length
    ? `every day at ${times
        .map((t) => {
          const [h, m] = String(t).split(":").map(Number);
          const ampm = h >= 12 ? "PM" : "AM";
          return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${ampm}`;
        })
        .join(", ")}`
    : "";
  return (
    <section className="kf-hero" aria-label="Price updates">
      <div>
        <h2>
          {auto.enabled
            ? "Prices update automatically"
            : "Prices update when you apply them"}
        </h2>
        <p>
          {auto.enabled
            ? `Your store prices are synced with the latest gold rates${timesText ? `, ${timesText}` : ""}.`
            : "Preview the new prices at today's gold rate, then apply them in one click. You can also switch on automatic updates."}
        </p>
        <div className="kf-hero-actions">
          {auto.enabled && auto.next && (
            <span className="kf-chip">
              <Icon d={ICONS.calendar} size={15} />
              Next update: {friendly(auto.next)}
            </span>
          )}
          <Link to="/app/updates" className="kf-btn gold">
            Update prices now
          </Link>
          <Link to="/app/settings" className="kf-btn ghost">
            {auto.enabled ? "Change times" : "Turn on automatic updates"}
          </Link>
        </div>
      </div>
      <div className="kf-live">
        <div className="kf-live-label">
          <span className={`kf-live-dot ${status === "live" ? "" : status}`} />
          24K gold · per gram
        </div>
        <div className="kf-live-price">
          {prices.gram24 > 0 ? money.format(prices.gram24) : "—"}
        </div>
        {live.usdPerOunce > 0 && (
          <div className="kf-live-sub">
            {usd.format(live.usdPerOunce)} /oz global spot
          </div>
        )}
        {prices.gramSilver > 0 && (
          <div className="kf-live-sub">
            Fine silver {money.format(prices.gramSilver)} /g
          </div>
        )}
      </div>
      <div className="kf-hero-art" aria-hidden="true">
        <KaratMark size={96} />
      </div>
    </section>
  );
}

function StatCards({ totals, runs, connections }) {
  const friendly = useFriendlyDate();
  const lastRun = runs.find((r) => r.kind === "apply" || r.kind === "auto");
  const applied = [...runs]
    .reverse()
    .filter((r) => r.kind === "apply" || r.kind === "auto")
    .map((r) => r.updatedCount);
  const others = connections.filter((c) => c.enabled !== false);
  const storeNames = ["Shopify", ...others.map((c) => c.name)];

  return (
    <div className="kf-stats">
      <Link to="/app/products" className="kf-card kf-stat">
        <span className="kf-icon">
          <Icon d={ICONS.chart} />
        </span>
        <div className="kf-stat-body">
          <div className="kf-stat-label">Total products</div>
          <div className="kf-stat-value">{totals ? totals.products : "—"}</div>
          <div className="kf-stat-help">
            {totals ? (
              <>
                <span className="kf-good">{totals.ready} ready</span>
                {totals.skipped ? (
                  <span className="kf-warn">· {totals.skipped} to fix</span>
                ) : null}
              </>
            ) : (
              "Could not load products"
            )}
          </div>
        </div>
      </Link>

      <Link to="/app/history" className="kf-card kf-stat">
        <span className="kf-icon">
          <Icon d={ICONS.sync} />
        </span>
        <div className="kf-stat-body">
          <div className="kf-stat-label">Last update</div>
          <div className="kf-stat-value">
            {lastRun ? friendly(lastRun.createdAt) : "Never"}
          </div>
          <div className="kf-stat-help">
            {!lastRun ? (
              "No updates yet"
            ) : lastRun.undone ? (
              <span className="kf-warn">Undone</span>
            ) : lastRun.failedCount ? (
              <span className="kf-bad">{lastRun.failedCount} failed</span>
            ) : (
              <span className="kf-good">
                ✓ Success · {lastRun.updatedCount} price
                {lastRun.updatedCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
      </Link>

      <Link to="/app/updates" className="kf-card kf-stat">
        <span className="kf-icon">
          <Icon d={ICONS.tag} />
        </span>
        <div className="kf-stat-body">
          <div className="kf-stat-label">Price changes</div>
          <div className="kf-stat-value">
            {totals
              ? totals.toChange
                ? `+${totals.toChange} product${totals.toChange === 1 ? "" : "s"}`
                : "Up to date"
              : "—"}
          </div>
          <div className="kf-stat-help">
            {totals
              ? totals.toChange
                ? "Would change at today's rate"
                : "Prices match today's rate"
              : ""}
          </div>
          <MiniSpark values={applied} />
        </div>
      </Link>

      <Link to="/app/connections" className="kf-card kf-stat">
        <span className="kf-icon">
          <Icon d={ICONS.store} />
        </span>
        <div className="kf-stat-body">
          <div className="kf-stat-label">Connected stores</div>
          <div className="kf-stat-value">
            {storeNames.length} store{storeNames.length === 1 ? "" : "s"}
          </div>
          <div className="kf-stat-help">
            <ShopifyBag />
            {storeNames.join(" · ")}
          </div>
        </div>
      </Link>
    </div>
  );
}

const RANGES = [
  { id: 7, label: "7D" },
  { id: 30, label: "30D" },
  { id: 90, label: "90D" },
];

function TrendCard({ history, prices, settings }) {
  const { money, money0 } = useShop();
  const [range, setRange] = useState(7);
  const [hover, setHover] = useState(null);

  // Oldest first, gold per gram (pure 24k, no premium) in the store currency.
  const points = useMemo(
    () =>
      [...(history || [])]
        .filter((h) => h.gold > 0)
        .slice(0, range)
        .reverse(),
    [history, range],
  );
  const first = points[0]?.gold;
  const last = points[points.length - 1]?.gold;
  const change = points.length > 1 ? ((last - first) / first) * 100 : null;

  // Draw at the real width so the labels never stretch on wide screens.
  const box = useRef(null);
  const [W, setW] = useState(640);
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
  const H = 240;
  const pad = { l: 64, r: 16, t: 16, b: 28 };
  const values = points.map((p) => p.gold);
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
    .map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.gold).toFixed(1)}`)
    .join(" ");
  const ticks = [0, 1, 2, 3].map((k) => min + ((max - min) * k) / 3);
  const labelEvery = Math.max(1, Math.ceil(points.length / 7));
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

  const included = PURITIES.filter((p) =>
    settings.includeKarats.includes(p.key),
  );

  return (
    <section className="kf-card" aria-label="Gold price trend">
      <div className="kf-head">
        <h2 className="kf-title">
          <Icon d={ICONS.bars} />
          Gold price trend
        </h2>
        <div className="kf-tabs" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => {
                setRange(r.id);
                setHover(null);
              }}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="kf-big">
        <strong>{prices.gram24 > 0 ? money.format(prices.gram24) : "—"}</strong>
        {change !== null && (
          <span className={change >= 0 ? "kf-good" : "kf-bad"}>
            {change >= 0 ? "↑" : "↓"} {change >= 0 ? "+" : ""}
            {change.toFixed(1)}%
          </span>
        )}
        <small>24K per gram, live</small>
      </div>

      {points.length < 2 ? (
        <div className="kf-empty">
          The chart fills in as KaratFlow saves one gold price a day. Check back
          tomorrow.
        </div>
      ) : (
        <div className="kf-chart" ref={box}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
            role="img"
            aria-label={`24K gold per gram over the last ${points.length} days`}
          >
            <defs>
              <linearGradient id="kf-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#C5A46D" stopOpacity=".38" />
                <stop offset="1" stopColor="#C5A46D" stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={pad.l}
                  x2={W - pad.r}
                  y1={y(t)}
                  y2={y(t)}
                  stroke="#EFEAE0"
                  vectorEffect="non-scaling-stroke"
                />
                <text x={pad.l - 10} y={y(t) + 4} textAnchor="end">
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
              stroke="#C5A46D"
              strokeWidth="2.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
            {points.length <= 31 &&
              points.map((p, i) => (
                <circle
                  key={p.day}
                  cx={x(i)}
                  cy={y(p.gold)}
                  r={i === shown ? 5 : 3}
                  fill={i === shown ? "#C5A46D" : "#fff"}
                  stroke={i === shown ? "#171A20" : "#C5A46D"}
                  strokeWidth={i === shown ? 2 : 1.5}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            {points.length > 31 && (
              <circle
                cx={x(shown)}
                cy={y(points[shown].gold)}
                r="5"
                fill="#C5A46D"
                stroke="#171A20"
                strokeWidth="2"
              />
            )}
            {points.map((p, i) =>
              i % labelEvery === 0 || i === points.length - 1 ? (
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
          <div
            className="kf-tip"
            style={{
              left: `${(x(shown) / W) * 100}%`,
              top: `${((y(points[shown].gold) - 12) / H) * 100}%`,
              // Keep the label inside the card at both ends of the chart.
              transform: `translate(${shown > points.length * 0.75 ? "-100%" : shown < points.length * 0.25 ? "0" : "-50%"}, -100%)`,
            }}
          >
            {money.format(points[shown].gold)}
            <span>{dayLabel(points[shown].day)}</span>
          </div>
        </div>
      )}

      {included.length > 0 && (
        <div className="kf-karats" aria-label="Today's prices per gram">
          {included.map((p) => {
            const price = prices.byKarat[p.key]?.price;
            return (
              <span key={p.key} className={`kf-karat ${p.metal}`}>
                <b>{p.label}</b>
                {price > 0 ? money0.format(price) : "—"}
              </span>
            );
          })}
          <Link
            to="/app/rates"
            className="kf-more"
            style={{ marginLeft: "auto" }}
          >
            Metal rates <Icon d={ICONS.arrow} size={14} />
          </Link>
        </div>
      )}
    </section>
  );
}

const ACTIVITY = {
  apply: { title: "Prices updated", tone: "gold", tag: "green" },
  auto: { title: "Automatic update", tone: "gold", tag: "green" },
  undo: { title: "Update undone", tone: "", tag: "sage" },
  restore: { title: "Price restored", tone: "", tag: "sage" },
  settings: { title: "Settings changed", tone: "", tag: "" },
  fix: { title: "Product fixed", tone: "", tag: "" },
  sync: { title: "Copied to other store", tone: "", tag: "sage" },
  connection: { title: "Connected stores", tone: "", tag: "sage" },
};

function activityTag(a) {
  const m = a.summary.match(/(\d+) (?:new )?prices?/);
  if ((a.action === "apply" || a.action === "auto") && m)
    return `+${m[1]} product${m[1] === "1" ? "" : "s"}`;
  if (/fail|problem|error/i.test(a.summary)) return "Check";
  return {
    settings: "Settings",
    fix: "Products",
    sync: "Sync",
    connection: "Stores",
    undo: "Undo",
    restore: "History",
    auto: "Auto",
    apply: "Manual",
  }[a.action];
}

function ActivityCard({ activity }) {
  const friendly = useFriendlyDate();
  return (
    <section className="kf-card" aria-label="Recent activity">
      <div className="kf-head">
        <h2 className="kf-title">
          <Icon d={ICONS.pulse} />
          Recent activity
        </h2>
        <Link to="/app/history" className="kf-more">
          View all <Icon d={ICONS.arrow} size={14} />
        </Link>
      </div>
      {!activity.length ? (
        <div className="kf-empty">
          Nothing yet. Price updates, settings changes and fixes will show here.
        </div>
      ) : (
        <ul className="kf-timeline">
          {activity.map((a) => {
            const meta = ACTIVITY[a.action] || { title: a.action, tone: "" };
            const bad = /fail|problem|error/i.test(a.summary);
            return (
              <li key={a.id}>
                <span
                  className={`kf-tl-dot ${bad ? "bad" : meta.tone}`}
                  aria-hidden="true"
                >
                  <Icon
                    d={bad ? ICONS.alert : meta.tone ? ICONS.check : ICONS.info}
                    size={14}
                  />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="kf-tl-title">{meta.title}</div>
                  <div className="kf-tl-sub" title={a.summary}>
                    {friendly(a.createdAt)} · {a.summary}
                  </div>
                </div>
                <span className={`kf-tag ${bad ? "red" : meta.tag}`}>
                  {activityTag(a)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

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

function FormulasCard({ settings }) {
  const active = activeFormulaOf(settings);
  const rest = settings.formulas.filter((f) => f.id !== active?.id);
  // Show the store's own formulas first, then the templates.
  rest.sort(
    (a, b) =>
      Number(b.id.startsWith("custom-")) - Number(a.id.startsWith("custom-")),
  );
  const list = [active, ...rest].filter(Boolean).slice(0, 3);
  return (
    <section className="kf-card" aria-label="Pricing formulas">
      <div className="kf-head">
        <h2 className="kf-title">
          <Icon d={ICONS.formula} />
          Pricing formulas
        </h2>
        <Link to="/app/pricing" className="kf-more">
          Manage formulas <Icon d={ICONS.arrow} size={14} />
        </Link>
      </div>
      <div className="kf-formulas">
        {list.map((f) => {
          const isActive = f.id === active?.id;
          return (
            <Link
              key={f.id}
              to="/app/pricing"
              className={`kf-formula ${isActive ? "active" : ""}`}
            >
              <div className="kf-formula-head">
                <span className="kf-formula-name">
                  {isActive && (
                    <span className="kf-check" aria-hidden="true">
                      <Icon d={ICONS.check} size={12} />
                    </span>
                  )}
                  <span>{f.name}</span>
                </span>
                {isActive && <span className="kf-tag">Active</span>}
              </div>
              <div className="kf-formula-expr">{readable(f.expression)}</div>
              {isActive && settings.vat?.enabled ? (
                <div className="kf-formula-expr" style={{ marginTop: 4 }}>
                  + {settings.vat.pct}% VAT on{" "}
                  {settings.vat.basis === "workmanship"
                    ? "workmanship"
                    : "the total"}
                </div>
              ) : null}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

function StoresPromo({ connections }) {
  const connected = connections.length > 0;
  return (
    <section className="kf-promo" aria-label="Connected stores">
      <span className="kf-icon small" aria-hidden="true">
        <Icon d={ICONS.store} size={18} />
      </span>
      <div style={{ position: "relative", zIndex: 1 }}>
        <h3>
          {connected ? "One price, every store" : "Sell on more channels"}
        </h3>
        <p>
          {connected
            ? "KaratFlow copies your new Shopify prices to your other stores by SKU after every update."
            : "Keep your Odoo prices in step with Shopify. KaratFlow copies each new price by SKU after every update."}
        </p>
        <Link to="/app/connections" className="kf-btn gold">
          {connected ? "Manage stores" : "Connect a store"}
          <Icon d={ICONS.arrow} size={16} />
        </Link>
      </div>
      <span className="kf-promo-art" aria-hidden="true">
        <KaratMark size={150} tone="white" />
      </span>
    </section>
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
      <div className="kf">
        <BlockStack gap="400">
          <TopBar live={live} onRefresh={refresh} refreshing={refreshing} />
          <ShopAlerts live={live} settings={settings} shop={data.shop} />
          <AutoRunBanner
            autoRun={data.auto.latest}
            lastManualAt={data.auto.lastManualAt}
            reviewAction={{
              content: "Go to Price Updates",
              url: "/app/updates",
            }}
          />
          <Hero auto={data.auto} live={live} prices={prices} />
          <StatCards
            totals={totals}
            runs={runs}
            connections={data.connections}
          />
          <div className="kf-row">
            <TrendCard
              history={data.history}
              prices={prices}
              settings={settings}
            />
            <ActivityCard activity={data.activity} />
          </div>
          <div className="kf-row">
            <FormulasCard settings={settings} />
            <StoresPromo connections={data.connections} />
          </div>
        </BlockStack>
      </div>
    </AppPage>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
