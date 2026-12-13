// Plan page: the store's Jewelry Evaluator plan and what each plan includes. Shopify hosts
// the page where the merchant picks a plan and approves the charge (Shopify App
// Pricing), so "Choose plan" opens that page; Shopify sends the merchant back here.
import { json } from "@remix-run/node";
import { useLoaderData, useRouteError } from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Button,
  Card,
  InlineGrid,
  InlineStack,
  Text,
} from "@shopify/polaris";
import { FriendlyError } from "../components/FriendlyError";
import { AppPage, useShop } from "../components/ui";
import { authenticate } from "../shopify.server";
import { shopifyConnector } from "../lib/connectors/shopify.server";
import { getShopPlan, planSelectionUrl } from "../lib/billing.server";
import { PLAN_ORDER, PLANS } from "../lib/plans";

export const meta = () => [{ title: "Plan · Jewelry Evaluator" }];

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const [shopInfo, plan] = await Promise.all([
    shopifyConnector(admin, session.shop).getStoreInfo(),
    // Always fresh here: the merchant may have just picked a plan.
    getShopPlan(admin, session.shop, { fresh: true }),
  ]);
  return json({
    shop: {
      currency: shopInfo.currency || "USD",
      currencyKnown: Boolean(shopInfo.currency),
      timeZone: shopInfo.timeZone || "UTC",
      name: shopInfo.name || session.shop.replace(".myshopify.com", ""),
    },
    plan,
    plans: PLAN_ORDER.map((k) => PLANS[k]),
    selectUrl: planSelectionUrl(session.shop),
  });
};

function PlanCard({ plan, current, selectUrl }) {
  const isCurrent = plan.key === current.key;
  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h2" variant="headingLg">
            {plan.name}
          </Text>
          {isCurrent && <Badge tone="success">Your plan</Badge>}
        </InlineStack>
        <Text as="p" variant="headingMd">
          {plan.price}
        </Text>
        {plan.key !== "free" && (
          <Text as="p" variant="bodySm" tone="subdued">
            7-day free trial
          </Text>
        )}
        <BlockStack gap="100">
          {plan.features.map((f) => (
            <Text as="p" key={f}>
              ✓ {f}
            </Text>
          ))}
        </BlockStack>
        {!isCurrent && current.source === "shopify" && (
          <Button
            url={selectUrl}
            target="_top"
            variant={plan.key === "pro" ? "primary" : undefined}
          >
            {`Choose ${plan.name}`}
          </Button>
        )}
      </BlockStack>
    </Card>
  );
}

export default function PlanPage() {
  const data = useLoaderData();
  return (
    <AppPage
      shop={data.shop}
      title="Plan"
      subtitle="Your Jewelry Evaluator plan and what each plan includes"
    >
      <PlanBody data={data} />
    </AppPage>
  );
}

function PlanBody({ data }) {
  const { formatDate } = useShop();
  const { plan } = data;
  return (
    <BlockStack gap="400">
      {plan.source === "unconfigured" && (
        <Banner tone="info" title="Plans aren't switched on yet">
          Billing isn&apos;t set up on the server yet, so every feature is on
          for this store.
        </Banner>
      )}
      {plan.source === "exempt" && (
        <Banner tone="info" title="This store has every feature for free." />
      )}
      {plan.source === "error" && (
        <Banner tone="warning" title="We couldn't check your plan right now">
          Every feature stays on until we can. Reload in a minute.
        </Banner>
      )}
      {plan.source === "shopify" && (
        <Card>
          <InlineStack align="space-between" blockAlign="center" gap="300">
            <BlockStack gap="100">
              <Text as="h2" variant="headingMd">
                {`You're on ${plan.name}`}
              </Text>
              {plan.trialEndsAt && (
                <Text as="p" tone="subdued">
                  Free trial until {formatDate(plan.trialEndsAt)}
                </Text>
              )}
              {plan.pendingKey && plan.pendingKey !== plan.key && (
                <Text as="p" tone="subdued">
                  Changes to {PLANS[plan.pendingKey]?.name} at the end of this
                  billing cycle.
                </Text>
              )}
              {plan.cancelAtEndOfCycle && (
                <Text as="p" tone="caution">
                  Ends at the end of this billing cycle.
                </Text>
              )}
            </BlockStack>
            <Button url={data.selectUrl} target="_top">
              {plan.subscribed ? "Change plan" : "Choose a plan"}
            </Button>
          </InlineStack>
        </Card>
      )}
      <InlineGrid columns={{ xs: 1, md: 3 }} gap="400">
        {data.plans.map((p) => (
          <PlanCard
            key={p.key}
            plan={p}
            current={plan}
            selectUrl={data.selectUrl}
          />
        ))}
      </InlineGrid>
      <Text as="p" variant="bodySm" tone="subdued">
        Shopify bills the plan on your Shopify invoice. You can change or cancel
        it at any time.
      </Text>
    </BlockStack>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
