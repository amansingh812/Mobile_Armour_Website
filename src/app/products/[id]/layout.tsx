import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { SITE_URL } from '@/lib/site';
import { productIdFromParam, productSegment, productPath, currentPrice } from '@/lib/products';
import { getProductById } from '@/lib/shop-data';
import { getShopCategoryByDb } from '@/data/shop-categories';
import { STORE, deliveryFee } from '@/data/store-settings';

/** Delivery cost and time for one unit at this price (Google merchant listings). */
function shippingDetails(price: number, orderIn: boolean) {
  if (!STORE.delivery.enabled) return undefined;
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: { '@type': 'MonetaryAmount', value: deliveryFee(price).toFixed(2), currency: 'AUD' },
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'AU' },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      // Ordered-in items: 2-3 business days to arrive at the kiosk; kiosk stock ships next business day.
      handlingTime: { '@type': 'QuantitativeValue', minValue: orderIn ? 2 : 0, maxValue: orderIn ? 3 : 1, unitCode: 'DAY' },
      // Australia Post: 2-5 business days after dispatch (STORE.delivery.timeText).
      transitTime: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 5, unitCode: 'DAY' },
    },
  };
}

/** Returns policy from STORE.returns: no change-of-mind returns unless a window is set. */
const returnPolicy =
  STORE.returns.changeOfMindDays > 0
    ? {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'AU',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: STORE.returns.changeOfMindDays,
        merchantReturnLink: `${SITE_URL}/delivery-returns#returns`,
      }
    : {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'AU',
        returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted',
        merchantReturnLink: `${SITE_URL}/delivery-returns#returns`,
      };

interface Props {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}

function shortDescription(text: string, max = 150): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, clean.lastIndexOf(' ', max)).replace(/[,.;:]$/, '') + '…';
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id: param } = await params;
  const id = productIdFromParam(param);
  // notFound() in metadata runs before streaming, so missing products get a real 404.
  if (!id) notFound();
  const p = await getProductById(id);
  if (!p) notFound();

  const price = currentPrice(p);
  const path = productPath(p);
  // Designs with phone options: say which phones in the title (people search by model).
  const models = p.variants?.length ? p.deviceCompatibility || [] : [];
  const fullName =
    models.length && !models.some((m) => p.name.includes(m))
      ? `${p.name} for ${models.length <= 2 ? models.join(' & ') : `${models.slice(0, 2).join(', ')} +${models.length - 2}`}`
      : p.name;
  const title = fullName.length <= 44 ? `${fullName} | Mobile Armour` : fullName;
  const description = `${shortDescription(p.description, 90)} $${price} at Mobile Armour, Warringal Shopping Centre, Heidelberg.`;
  const image = p.imageUrl?.startsWith('http') ? p.imageUrl : p.imageUrl ? `${SITE_URL}${p.imageUrl}` : undefined;

  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title: `${fullName} - Mobile Armour Heidelberg`,
      description,
      url: path,
      siteName: 'Mobile Armour',
      locale: 'en_AU',
      type: 'website',
      images: image ? [{ url: image, width: 800, height: 800, alt: p.name }] : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title: `${p.name} - Mobile Armour`,
      description,
      images: image ? [image] : undefined,
    },
  };
}

export default async function ProductDetailLayout({ params, children }: Props) {
  const { id: param } = await params;
  const id = productIdFromParam(param);
  const p = id ? await getProductById(id) : null;

  if (p) {
    // One URL per product: old /products/{id} links and outdated slugs 308 to the current one.
    const expected = productSegment(p);
    if (decodeURIComponent(param) !== expected) permanentRedirect(productPath(p));
  }

  if (!p) return <>{children}</>;

  const url = `${SITE_URL}${productPath(p)}`;
  const images = [p.imageUrl, ...(p.images || [])]
    .filter(Boolean)
    .map((src) => (src.startsWith('http') ? src : `${SITE_URL}${src}`));
  const inStock = typeof p.stock === 'number' ? p.stock > 0 : true;
  const shopCat = getShopCategoryByDb(p.category);
  const orderIn = p.fulfilment === 'order-in';

  const productSchema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    description: p.description,
    image: Array.from(new Set(images)),
    sku: p._id,
    // No `brand`: Product.brand is the phone brand (e.g. Apple), not the accessory maker.
    category: p.category,
    // One Offer per option (phone/colour), each with delivery and returns, so
    // Google can show it as a merchant listing; AggregateOffer can't carry those.
    offers: p.variants?.length
      ? p.variants.map((v) => {
          return {
            '@type': 'Offer',
            url,
            sku: v.sku,
            priceCurrency: 'AUD',
            price: v.price.toFixed(2),
            itemCondition: 'https://schema.org/NewCondition',
            availability: v.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
            shippingDetails: shippingDetails(v.price, orderIn),
            hasMerchantReturnPolicy: returnPolicy,
            seller: { '@id': `${SITE_URL}/#business` },
          };
        })
      : {
          '@type': 'Offer',
          url,
          priceCurrency: 'AUD',
          price: currentPrice(p).toFixed(2),
          itemCondition: 'https://schema.org/NewCondition',
          availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          shippingDetails: shippingDetails(currentPrice(p), orderIn),
          hasMerchantReturnPolicy: returnPolicy,
          seller: { '@id': `${SITE_URL}/#business` },
        },
  };

  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: 'Shop', item: `${SITE_URL}/products` },
      ...(shopCat
        ? [{ '@type': 'ListItem', position: 3, name: shopCat.name, item: `${SITE_URL}/shop/${shopCat.slug}` }]
        : []),
      { '@type': 'ListItem', position: shopCat ? 4 : 3, name: p.name },
    ],
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(productSchema) }} />
      {children}
    </>
  );
}
