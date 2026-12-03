'use client';

import { useEffect, useMemo, useState, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useCart } from '@/hooks/useCart';
import { track, gaItem, gaValue } from '@/lib/analytics';
import { lineKey } from '@/types/product';
import { slugify } from '@/lib/products';
import {
  priceCart,
  money,
  dealLabel,
  dealSummary,
  glassPairDevice,
  isCameraGuard,
  isScreenGlass,
  type DealKind,
  type Fulfilment,
  type PricedItem,
  findPromo,
  bannerPromo,
} from '@/lib/pricing';
import { productPath, currentPrice } from '@/lib/products';
import { STORE, deliveryFeeText } from '@/data/store-settings';
import { BUSINESS, fullAddress } from '@/data/business';
import '@/components/site/page.css';
import '@/components/store/store.css';
import './cart-page.css';

const FULFIL_KEY = 'ma-fulfilment';
const PROMO_KEY = 'ma-promo';

export default function CartPage() {
  const { state, updateQuantity, removeItem } = useCart();
  const [fulfilment, setFulfilment] = useState<Fulfilment>(STORE.clickAndCollect.enabled ? 'collect' : 'delivery');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Discount code: what's typed, and the code applied (checked again on the server at checkout).
  const [promoInput, setPromoInput] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      const f = localStorage.getItem(FULFIL_KEY);
      if (f === 'collect' || f === 'delivery') setFulfilment(f);
      const saved = localStorage.getItem(PROMO_KEY);
      if (saved && findPromo(saved)) setPromoCode(saved);
      else if (saved) localStorage.removeItem(PROMO_KEY);
    } catch {}
  }, []);

  const applyPromo = () => {
    const p = findPromo(promoInput);
    if (!p) {
      setPromoMsg(promoInput.trim() ? `${promoInput.trim().toUpperCase()} isn't a valid code right now.` : 'Enter a code.');
      return;
    }
    setPromoCode(p.code);
    setPromoInput('');
    setPromoMsg(null);
    try {
      localStorage.setItem(PROMO_KEY, p.code);
    } catch {}
  };
  const removePromo = () => {
    setPromoCode('');
    setPromoMsg(null);
    try {
      localStorage.removeItem(PROMO_KEY);
    } catch {}
  };
  // GA4 view_cart once the saved cart has loaded (once per visit to the page).
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current || state.items.length === 0) return;
    viewed.current = true;
    const items = state.items.map((i) => gaItem(i.product, i.quantity));
    track('view_cart', { value: gaValue(items), items });
  }, [state.items]);

  const choose = (f: Fulfilment) => {
    setFulfilment(f);
    try {
      localStorage.setItem(FULFIL_KEY, f);
    } catch {}
  };

  const priced: PricedItem[] = useMemo(
    () =>
      state.items.map((i) => ({
        id: lineKey(i.product),
        name: i.product.name,
        unitPrice: currentPrice(i.product),
        quantity: i.quantity,
        category: i.product.category,
        devices: i.product.deviceCompatibility || [],
      })),
    [state.items]
  );
  const totals = priceCart(priced, fulfilment, promoCode);
  const dealOf = new Map<string, { kind: DealKind; percent: number }>();
  for (const b of totals.bundles) for (const id of b.ids) dealOf.set(id, { kind: b.kind, percent: b.percent });

  // Suggest completing a deal: screen glass with no camera guard (or the
  // reverse) for an eligible phone; or, when the bundle is on, a case with no glass.
  const upsell = useMemo(() => {
    for (const i of priced) {
      if (dealOf.has(i.id) || !i.devices.length) continue;
      const gp = glassPairDevice(i.devices);
      if (gp && isScreenGlass(i.category, i.name))
        return { kind: 'glassPair' as const, device: gp, need: 'camera lens guard', pct: STORE.glassPair.discountPercent };
      if (gp && isCameraGuard(i.category, i.name))
        return { kind: 'glassPair' as const, device: gp, need: 'screen protector', pct: STORE.glassPair.discountPercent };
      if (!STORE.bundle.enabled) continue;
      if (i.category === 'Cases')
        return { kind: 'bundle' as const, device: i.devices[0], need: 'screen protector', pct: STORE.bundle.discountPercent };
      if (isScreenGlass(i.category, i.name))
        return { kind: 'bundle' as const, device: i.devices[0], need: 'case', pct: STORE.bundle.discountPercent };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priced, totals.bundles.length]);

  const pay = async () => {
    setBusy(true);
    setError(null);
    const gaItems = state.items.map((i) => gaItem(i.product, i.quantity));
    track('begin_checkout', { value: totals.total, items: gaItems });
    track('add_shipping_info', {
      value: totals.total,
      shipping_tier: fulfilment === 'collect' ? 'click_and_collect' : 'delivery',
      items: gaItems,
    });
    try {
      const res = await fetch('/api/payments/create-payment-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fulfilment,
          promoCode: totals.promo?.code,
          items: state.items.map((i) => ({
            id: i.product._id,
            sku: i.product.variantSku,
            model: i.product.model,
            quantity: i.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || 'Checkout failed');
      try {
        localStorage.setItem(
          'pendingOrder',
          JSON.stringify({
            sessionId: data.sessionId,
            fulfilment,
            items: state.items,
            total: data.totals?.total ?? totals.total,
            createdAt: new Date().toISOString(),
          })
        );
      } catch {}
      window.location.href = data.url;
    } catch (e: any) {
      setError(e.message || 'Checkout failed');
      setBusy(false);
    }
  };

  if (state.items.length === 0) {
    return (
      <main className="ma-page">
        <div className="ma-wrap ma-cart-empty">
          <h1 className="ma-h1">Your cart is empty</h1>
          <p>Cases, screen protectors and chargers for your phone, ready to collect at Warringal or delivered.</p>
          <div className="ma-actions">
            <Link href="/products" className="ma-btn ma-btn--primary">
              Shop accessories
            </Link>
            <Link href="/bundle" className="ma-btn ma-btn--outline">
              Build a protection bundle
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="ma-page ma-cart">
      <div className="ma-wrap">
        <h1 className="ma-h1" style={{ fontSize: 36, padding: '28px 0 20px' }}>
          Your cart
        </h1>
        <div className="ma-cart__layout">
          <div className="ma-cart__main">
            <section aria-label="Items" className="ma-cart__box">
              <ul className="ma-cart__items">
                {state.items.map((item) => {
                  const p = item.product;
                  const unit = currentPrice(p);
                  const key = lineKey(p);
                  const href = p.model ? `${productPath(p)}?model=${slugify(p.model)}` : productPath(p);
                  return (
                    <li key={key} className="ma-cart__item">
                      <Link href={href} className="ma-cart__thumb">
                        {p.imageUrl && <Image src={p.imageUrl} alt="" fill sizes="88px" />}
                      </Link>
                      <div className="ma-cart__info">
                        <Link href={href} className="ma-cart__name">
                          {p.name}
                        </Link>
                        {p.variantLabel ? (
                          <span className="ma-cart__fit">✓ {p.variantLabel}</span>
                        ) : p.deviceCompatibility?.length ? (
                          <span className="ma-cart__fit">✓ Fits {p.deviceCompatibility.slice(0, 2).join(', ')}</span>
                        ) : null}
                        {dealOf.has(key) && (
                          <span className="ma-cart__bundle">
                            {dealLabel(dealOf.get(key)!.kind)}: {dealOf.get(key)!.percent}% off
                          </span>
                        )}
                        <button type="button" className="ma-cart__remove" onClick={() => removeItem(key)}>
                          Remove
                        </button>
                      </div>
                      <div className="ma-qty" role="group" aria-label={`Quantity of ${p.name}`}>
                        <button
                          type="button"
                          aria-label="Decrease quantity"
                          onClick={() => (item.quantity <= 1 ? removeItem(key) : updateQuantity(key, item.quantity - 1))}
                        >
                          −
                        </button>
                        <span aria-live="polite">{item.quantity}</span>
                        <button
                          type="button"
                          aria-label="Increase quantity"
                          onClick={() => updateQuantity(key, Math.min(20, item.quantity + 1))}
                        >
                          +
                        </button>
                      </div>
                      <strong className="ma-cart__line">{money(unit * item.quantity)}</strong>
                    </li>
                  );
                })}
              </ul>
              {upsell && (
                <div className="ma-cart__upsell">
                  <div>
                    <strong>
                      Add a {upsell.need} for your {upsell.device} and save {upsell.pct}% on both
                    </strong>
                    <span>
                      {dealLabel(upsell.kind)} discount applies automatically
                      {STORE.freeFitting ? '; glass fitted free at the kiosk' : ''}.
                    </span>
                  </div>
                  <Link
                    href={
                      upsell.kind === 'glassPair'
                        ? `/shop/screen-protectors/${slugify(upsell.device)}`
                        : `/bundle?device=${encodeURIComponent(upsell.device)}`
                    }
                    className="ma-btn ma-btn--dark"
                  >
                    {upsell.kind === 'glassPair' ? `Shop ${upsell.need}s` : 'Complete the bundle'}
                  </Link>
                </div>
              )}
            </section>

            <section aria-labelledby="how" className="ma-cart__box">
              <h2 id="how" className="ma-cart__h2">
                How do you want it?
              </h2>
              <div className="ma-fulfil" role="radiogroup" aria-labelledby="how">
                {STORE.clickAndCollect.enabled && (
                  <label className={`ma-fulfil__opt${fulfilment === 'collect' ? ' is-on' : ''}`}>
                    <input
                      type="radio"
                      name="fulfilment"
                      className="ma-sr"
                      checked={fulfilment === 'collect'}
                      onChange={() => choose('collect')}
                    />
                    <span className="ma-fulfil__top">
                      <strong>Click & collect at Warringal</strong>
                      <span className="ma-fulfil__badge is-free">FREE</span>
                    </span>
                    <span className="ma-fulfil__sub">
                      Pick up at {BUSINESS.address.unit}, {STORE.clickAndCollect.readyText}.
                      {STORE.freeFitting ? ' We check the fit and fit your glass while you wait.' : ''}
                    </span>
                  </label>
                )}
                {STORE.delivery.enabled && (
                  <label className={`ma-fulfil__opt${fulfilment === 'delivery' ? ' is-on' : ''}`}>
                    <input
                      type="radio"
                      name="fulfilment"
                      className="ma-sr"
                      checked={fulfilment === 'delivery'}
                      onChange={() => choose('delivery')}
                    />
                    <span className="ma-fulfil__top">
                      <strong>Delivery</strong>
                      <span className={`ma-fulfil__badge${STORE.delivery.fee === 0 ? ' is-free' : ''}`}>
                        {deliveryFeeText()}
                      </span>
                    </span>
                    <span className="ma-fulfil__sub">
                      {STORE.delivery.carrier}, {STORE.delivery.timeText}.
                      {STORE.returns.walkIn ? ' Returns can still be dropped at the kiosk.' : ''}
                    </span>
                  </label>
                )}
              </div>
              {fulfilment === 'collect' ? (
                <p className="ma-fulfil__note">
                  <strong>Collect from:</strong> {fullAddress}. We&apos;ll text you when your order is ready.
                </p>
              ) : (
                <p className="ma-fulfil__note">You&apos;ll enter your delivery address on the secure payment page.</p>
              )}
            </section>
          </div>

          <aside className="ma-cart__summary" aria-label="Order summary">
            <h2 className="ma-cart__h2">Order summary</h2>
            <dl>
              <div>
                <dt>Items</dt>
                <dd>{money(totals.subtotal)}</dd>
              </div>
              {totals.bundleSaving > 0 && (
                <div className="is-saving">
                  <dt>{dealSummary(totals.bundles)}</dt>
                  <dd>−{money(totals.bundleSaving)}</dd>
                </div>
              )}
              {totals.promo && (
                <div className="is-saving">
                  <dt>
                    {totals.promo.code} ({totals.promo.percent}% off){' '}
                    <button type="button" className="ma-cart__promo-remove" onClick={removePromo}>
                      Remove
                    </button>
                  </dt>
                  <dd>−{money(totals.promo.saving)}</dd>
                </div>
              )}
              <div>
                <dt>{fulfilment === 'collect' ? 'Click & collect' : 'Delivery'}</dt>
                <dd className={totals.shipping === 0 ? 'is-free' : undefined}>
                  {totals.shipping === 0 ? 'Free' : money(totals.shipping)}
                </dd>
              </div>
              <div className="is-total">
                <dt>Total (incl. GST)</dt>
                <dd>{money(totals.total)}</dd>
              </div>
            </dl>
            {!totals.promo && (
              <form
                className="ma-cart__promo"
                onSubmit={(e) => {
                  e.preventDefault();
                  applyPromo();
                }}
              >
                <label htmlFor="ma-promo">Discount code</label>
                <div>
                  <input
                    id="ma-promo"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value)}
                    placeholder={bannerPromo()?.code || 'Code'}
                    autoComplete="off"
                    autoCapitalize="characters"
                  />
                  <button type="submit" className="ma-btn ma-btn--outline">
                    Apply
                  </button>
                </div>
                {promoMsg && <p role="alert">{promoMsg}</p>}
              </form>
            )}
            {error && (
              <p className="ma-cart__error" role="alert">
                {error}
              </p>
            )}
            <button type="button" className="ma-btn ma-btn--primary ma-add-full" onClick={pay} disabled={busy}>
              {busy ? 'Opening secure checkout…' : fulfilment === 'collect' ? 'Pay and collect' : 'Pay and get it delivered'}
            </button>
            <p className="ma-cart__secure">Secure payment by Stripe: card, Apple Pay, Google Pay</p>
            <ul className="ma-cart__promises">
              {STORE.fitGuarantee && (
                <li>
                  ✓ <strong>Fit guarantee</strong>: wrong model? Swap it the same day
                </li>
              )}
              {STORE.returns.walkIn && (
                <li>
                  ✓ <strong>Walk-in returns</strong> at the kiosk, no posting back
                </li>
              )}
              <li>
                ✓ Questions? Call <a href={BUSINESS.phoneHref}>{BUSINESS.phoneDisplay}</a>
              </li>
            </ul>
            <Link href="/delivery-returns" className="ma-link" style={{ fontSize: 14 }}>
              Delivery, collection and returns →
            </Link>
          </aside>
        </div>
      </div>
    </main>
  );
}
