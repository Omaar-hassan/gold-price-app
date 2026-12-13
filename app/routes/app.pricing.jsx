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
  FormulaAssignCard,
  FormulaCard,
  RulesCard,
  VatCard,
} from "../components/pricing";
import { loadContext, pageAction } from "../lib/pages.server";
import { karatPrices } from "../lib/pricing";

export const meta = () => [{ title: "Formula · Jewelry Evaluator" }];
export const shouldRevalidate = ({ formMethod, defaultShouldRevalidate }) =>
  formMethod ? false : defaultShouldRevalidate;

export const loader = async ({ request }) => {
  const ctx = await loadContext(request);
  return json(ctx.common);
};
export const action = pageAction;

// The settings this page edits (and saves). Making charges, diamonds and the
// optional costs live on the Charges page.
const KEYS = [
  "formulas",
  "activeFormulaId",
  "formulaAssignments",
  "vat",
  "discountPerPiece",
  "rounding",
];

export default function FormulaPage() {
  const data = useLoaderData();
  const form = useSettingsForm(
    data.settings,
    KEYS,
    "/app/pricing?_data=routes%2Fapp.pricing",
  );
  const { settings, setSettings, set } = form;
  const prices = useMemo(
    () => karatPrices(data.live, settings),
    [data.live, settings],
  );

  return (
    <AppPage
      shop={data.shop}
      title="Formula"
      subtitle="How each product's price is calculated"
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
        <Layout>
          <Layout.Section>
            <BlockStack gap="400">
              <FormulaCard
                settings={settings}
                setSettings={setSettings}
                prices={prices}
                taxesIncluded={data.taxesIncluded}
                canCustom={data.plan?.canCustomFormula !== false}
              />
              <FormulaAssignCard
                settings={settings}
                setSettings={setSettings}
                saved={form.saved}
                canAssign={data.plan?.canAssignFormula !== false}
              />
            </BlockStack>
          </Layout.Section>
          <Layout.Section variant="oneThird">
            <BlockStack gap="400">
              <VatCard
                settings={settings}
                set={set}
                taxesIncluded={data.taxesIncluded}
              />
              <RulesCard settings={settings} set={set} />
            </BlockStack>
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
