/** The shop's own website, answered by the engine in Rust (ADR-049, ADR-056); the same numbers and names stand there. Every word on it was written by the shop; texts are plain, never markup. */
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
  // What the law asks of a website that takes orders (ADR-061).
  legalName: string | null;
  email: string | null;
  /** Addresses of the other branches, as lines. */
  branches: string | null;
  /** Fourteen digits. */
  fssai: string | null;
  /** Who hears complaints. */
  officerName: string | null;
  officerRole: string | null;
  officerPhone: string | null;
  /** Returns, refunds, exchange. */
  returns: string | null;
  returnsTa: string | null;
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
  /** Fields of `SiteDetails` the published site still lacks before it may take orders; null: nothing is published. */
  owed: string[] | null;
  orders: SiteOrder[];
}
/** A complaint from the website, for the shop (ADR-061). */
export interface SiteComplaint {
  id: string;
  number: number;
  /** The number of the order it is about, as it was written. */
  order: number | null;
  /** Null once they are no longer needed. */
  name: string | null;
  phone: string | null;
  message: string | null;
  answer: string | null;
  createdAt: string;
  seenAt: string | null;
  closedAt: string | null;
  /** To be looked at, and to be answered, by then. */
  seeBy: string;
  answerBy: string;
  late: boolean;
}
export interface SiteComplaints {
  complaints: SiteComplaint[];
}
/** Pictures of one item. */
export const SITE_ITEM_PICTURES_MAX = 5;
/** Items with a picture, in one shop. */
export const SITE_PICTURES_MAX = 300;
