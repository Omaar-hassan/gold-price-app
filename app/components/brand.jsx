// KaratFlow brand: the colour palette and the "linked facets" logo
// (two interlocking diamond links: metal and market).

export const BRAND = {
  name: "KaratFlow",
  midnight: "#171A20",
  champagne: "#C5A46D",
  ivory: "#F5F2EB",
  sage: "#87938A",
  white: "#FFFFFF",
};

/**
 * The logo mark. tone: "color" (sage + champagne), "white", "midnight".
 * size is the height in pixels; the mark is wider than it is tall.
 */
export function KaratMark({ size = 24, tone = "color", title }) {
  const left =
    tone === "white"
      ? BRAND.white
      : tone === "midnight"
        ? BRAND.midnight
        : BRAND.sage;
  const right =
    tone === "white"
      ? BRAND.white
      : tone === "midnight"
        ? BRAND.midnight
        : BRAND.champagne;
  return (
    <svg
      width={(size * 46) / 28}
      height={size}
      viewBox="0 0 46 28"
      role={title ? "img" : "presentation"}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ display: "block", flex: "none" }}
    >
      <rect
        x="7.5"
        y="6.5"
        width="15"
        height="15"
        rx="4"
        transform="rotate(45 15 14)"
        fill="none"
        stroke={left}
        strokeWidth="3.2"
      />
      <rect
        x="23.5"
        y="6.5"
        width="15"
        height="15"
        rx="4"
        transform="rotate(45 31 14)"
        fill="none"
        stroke={right}
        strokeWidth="3.2"
      />
    </svg>
  );
}

/** Mark + "KaratFlow" word. dark: for a midnight background. */
export function KaratLogo({ size = 22, dark = false }) {
  return (
    <span className="kf-logo" style={{ fontSize: size }}>
      <KaratMark size={size * 1.05} />
      <span className="kf-logo-word">
        <span style={{ color: dark ? BRAND.white : BRAND.midnight }}>
          Karat
        </span>
        <span style={{ color: BRAND.champagne }}>Flow</span>
      </span>
    </span>
  );
}
