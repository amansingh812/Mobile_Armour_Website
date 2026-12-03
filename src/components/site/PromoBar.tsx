"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { bannerPromo } from "@/lib/pricing";

/** "15% off with code XMAS15" strip above the header while a banner code is live (see STORE.promoCodes). */
export default function PromoBar() {
  const pathname = usePathname() || "";
  const [promo, setPromo] = useState(() => bannerPromo());
  const [copied, setCopied] = useState(false);
  // Pages are cached, so check the dates again in the browser: the strip disappears when the code ends.
  useEffect(() => setPromo(bannerPromo()), []);
  if (!promo || pathname.startsWith("/admin")) return null;
  const until = new Date(promo.ends).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Melbourne" });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(promo.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <div className="ma-promobar" role="region" aria-label={promo.label}>
      <p>
        <strong>{promo.label}:</strong> {promo.percent}% off cases, glass &amp; accessories with code{" "}
        <button type="button" className="ma-promobar__code" onClick={copy} aria-label={`Copy code ${promo.code}`}>
          {promo.code}
        </button>
        {copied ? <span className="ma-promobar__copied"> copied</span> : null}
        <span className="ma-promobar__until"> · until {until}</span>{" "}
        <Link href="/products" className="ma-promobar__link">
          Shop now →
        </Link>
      </p>
    </div>
  );
}
