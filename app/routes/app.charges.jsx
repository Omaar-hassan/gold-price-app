import { useMemo } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useRouteError } from "@remix-run/react";
import { BlockStack, Layout } from "@shopify/polaris";
import { FriendlyError } from "../components/FriendlyError";
import {
  AppPage,
  NoticeBanner,
  SaveBar,
  useSettingsForm,
} from "../components/ui";
import {
  DiamondsCard,
  MakingChargesCard,
  OptionalCostsCard,
} from "../components/pricing";
import { loadContext, pageAction } from "../lib/pages.server";
import { karatPrices } from "../lib/pricing";

export const meta = () => [{ title: "Charges · Jewelry Evaluator" }];
export const shouldRevalidate = ({ formMethod, defaultShouldRevalidate }) =>
  formMethod ? false : defaultShouldRevalidate;

export const loader = async ({ request }) => {
  const ctx = await loadContext(request);
  return json(ctx.common);
};
export const action = pageAction;

// The settings this page edits (and saves): what is added on top of the metal.
// The formula, VAT, discount and rounding live on the Formula page.
const KEYS = [
  "makingDefault",
  "makingGroups",
  "ungrouped",
  "wastagePct",
  "makingPct",
  "fixedFee",
  "profitPct",
  "diamonds",
];

export default function Charges() {
  const data = useLoaderData();
  const form = useSettingsForm(
    data.settings,
    KEYS,
    "/app/charges?_data=routes%2Fapp.charges",
  );
  const { settings, setSettings, set } = form;
  const prices = useMemo(
    () => karatPrices(data.live, settings),
    [data.live, settings],
  );

  return (
    <AppPage
      shop={data.shop}
      title="Charges"
      subtitle="What you add on top of the metal: making charges, stones and other costs"
      primaryAction={{
        content: "Save",
        onAction: form.save,
        loading: form.saving,
        disabled: !form.dirty,
      }}
    >
      <BlockStack gap="400">
        <NoticeBanner
          notice={form.notice}
          onDismiss={() => form.setNotice(null)}
        />
        <MakingChargesCard settings={settings} setSettings={setSettings} />
        <Layout>
          <Layout.Section>
            <DiamondsCard
              settings={settings}
              setSettings={setSettings}
              usdRate={prices.usdRate}
            />
          </Layout.Section>
          <Layout.Section variant="oneThird">
            <OptionalCostsCard settings={settings} set={set} />
          </Layout.Section>
        </Layout>
        <SaveBar form={form} />
      </BlockStack>
    </AppPage>
  );
}

export function ErrorBoundary() {
  return <FriendlyError error={useRouteError()} />;
}
