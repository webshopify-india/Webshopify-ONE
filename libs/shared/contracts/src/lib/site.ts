/** The shop's own website (ADR-049). Every word on it was written by the shop; texts are plain, never markup. */
export interface SiteDetails {
  /** The language the site opens in; the other one is a link away. */
  lang: 'ta' | 'en';
  name: string;
  nameTa: string | null;
  about: string | null;
  aboutTa: string | null;
  address: string | null;
  addressTa: string | null;
  phone: string | null;
  /** Ten digits, without the country's code. */
  whatsapp: string | null;
  /** Monday first; null: closed that day. */
  hours: Array<SiteHours | null>;
  /** "Closed 1 to 4 in the afternoon", a holiday. */
  hoursNote: string | null;
  hoursNoteTa: string | null;
  showPrices: boolean;
}

export interface SiteHours {
  /** HH:MM, the shop's own clock. */
  open: string;
  close: string;
}

/** What the owner's page about the website shows. */
export interface SiteView {
  /** The domain shop websites live under; null: none has been chosen, so that nothing can be published yet. */
  zone: string | null;
  slug: string | null;
  /** Saved at least once. Before that `details` holds what the shop has already told elsewhere. */
  saved: boolean;
  details: SiteDetails;
  publishedAt: string | null;
  /** What was saved after the last publishing is not on the site yet. */
  changed: boolean;
  /** Why the platform has taken the site down; null: it has not. */
  blocked: string | null;
  /** In a demo the site asks search engines to leave it out, and closes with the demo. */
  demo: boolean;
  items: SiteCounts;
  /** The picture of the shop, small, as an address that carries it. */
  picture: string | null;
}

export interface SiteCounts {
  shown: number;
  all: number;
  /** Of `all`, those that may not stand on a website. */
  keptOff: number;
}

export interface SiteItem {
  id: string;
  name: string;
  nameTa: string | null;
  price: number;
  shown: boolean;
  /** Why it cannot be shown: the law keeps such goods off (ADR-050). */
  keptOff: 'tobacco' | 'infant' | 'alcohol' | 'medicine' | null;
  /** Its picture, very small, as an address that carries it. */
  picture: string | null;
}

/** More than this is not put on one page. */
export const SITE_ITEMS_MAX = 500;
/** The pictures of one item, the first one first. Answered by the engine (ADR-054). */
export interface SiteGallery {
  pictures: Array<{ key: string; /** Very small, as an address that carries it. */ picture: string }>;
}

/** One item on a page of its own, in the words of one language. Asked for by the engine; nothing in it a visitor may not know. */
export interface SiteItemPage {
  lang: 'ta' | 'en';
  shop: string;
  name: string;
  /** "₹62.50 / Kilogram"; null where the shop shows no prices. */
  price: string | null;
  mrp: string | null;
  taxes: string | null;
  /** To ask about this item by WhatsApp. */
  ask: { href: string; label: string } | null;
  /** Where the list is. */
  back: string;
  pictures: Array<{ small: string; large: string | null; width: number; height: number }>;
}

/** What can be ordered, in the words of one language. Asked for by the engine (ADR-055). */
export interface SiteGoods {
  shop: string;
  back: string;
  items: Array<{ id: string; name: string; group: string; /** As on the list; null where the shop shows no prices. */ price: string | null; unit: string; /** "1", or "0.05" for what is weighed. */ step: string }>;
}

export type SitePriceProblem = 'EMPTY' | 'QTY' | 'MANY' | 'GONE';
/** Quantities made into an order: priced by the same arithmetic as a bill. */
export interface SitePriced {
  shop: string;
  back: string;
  problem: SitePriceProblem | null;
  lines: Array<{ id: string; name: string; nameTa: string | null; unit: string; unitTa: string | null; qty: string; price: string; total: string; /** For the shopper, in their language. */ shown: { name: string; qty: string; total: string | null } }>;
  total: string;
  shownTotal: string | null;
}

export type SiteOrderStatus = 'new' | 'accepted' | 'ready' | 'done' | 'declined' | 'cancelled';
/** An order for the shop's own people, from the engine. */
export interface SiteOrder {
  id: string;
  number: number;
  status: SiteOrderStatus;
  /** Null once it is no longer needed. */
  name: string | null;
  phone: string | null;
  note: string | null;
  total: number;
  createdAt: string;
  lines: Array<{ name: string; nameTa: string | null; unit: string; unitTa: string | null; qty: number; price: number; total: number }>;
}
export interface SiteOrders {
  /** Whether the website takes orders now. */
  open: boolean;
  orders: SiteOrder[];
}
/** Different items in one order. */
export const SITE_ORDER_LINES_MAX = 50;

/** Pictures of one item. */
export const SITE_ITEM_PICTURES_MAX = 5;
/** Items with a picture, in one shop. */
export const SITE_PICTURES_MAX = 300;
/** What is sent of a picture; the browser makes a photo smaller before. */
export const SITE_PICTURE_BYTES_MAX = 2 * 1024 * 1024;
