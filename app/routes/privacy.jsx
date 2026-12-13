// Public privacy policy page (the App Store listing needs a privacy policy URL).
// The contact address comes from SUPPORT_EMAIL on the server.
import { useLoaderData } from "@remix-run/react";

export const meta = () => [{ title: "Privacy policy · Jewelry Evaluator" }];

export const loader = () => ({
  email: process.env.SUPPORT_EMAIL || "",
  updated: "December 8, 2026",
});

const box = {
  maxWidth: 760,
  margin: "40px auto",
  padding: "0 20px",
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  lineHeight: 1.6,
  color: "#353535",
};

export default function Privacy() {
  const { email, updated } = useLoaderData();
  return (
    <main style={box}>
      <h1>Jewelry Evaluator privacy policy</h1>
      <p>Last updated: {updated}</p>
      <p>
        Jewelry Evaluator is a Shopify app that updates product prices from the live
        gold and silver price. This policy explains what the app stores and why.
      </p>
      <h2>What we store</h2>
      <ul>
        <li>
          Your store&apos;s domain and the access token Shopify gives the app,
          so it can read and update your products.
        </li>
        <li>
          Your Jewelry Evaluator settings: pricing formulas, making charges, safety
          rules and schedules.
        </li>
        <li>
          Product and variant names, prices and price changes made by the app,
          so you can see the history and undo changes.
        </li>
        <li>
          The Shopify staff ID of the person who made a change, shown in the
          activity log.
        </li>
        <li>
          API keys you enter for a gold price source or a connected store (such
          as Odoo). These are stored encrypted.
        </li>
      </ul>
      <h2>What we don&apos;t store</h2>
      <p>
        Jewelry Evaluator does not read or store your customers&apos; personal data or
        orders.
      </p>
      <h2>Who we share it with</h2>
      <p>
        We don&apos;t sell your data. It is kept with our hosting and database
        providers. If you choose a gold price source or connect another store,
        the app sends requests to that service using the key you entered.
      </p>
      <h2>Deleting your data</h2>
      <p>
        When you uninstall Jewelry Evaluator, saved API keys are deleted right away.
        Shopify then asks us to delete all of your store&apos;s data, and we do
        so within 48 hours of that request.
      </p>
      <h2>Contact</h2>
      <p>
        Questions about this policy:{" "}
        {email ? (
          <a href={`mailto:${email}`}>{email}</a>
        ) : (
          "contact us through the app listing"
        )}
        .
      </p>
    </main>
  );
}
