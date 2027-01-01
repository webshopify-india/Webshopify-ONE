import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { keptOffSite } from '@webshopify-one/catalogue';
import { SITE_ITEMS_MAX, accountAccess, type SiteCounts, type SiteDetails, type SiteItem, type SiteGoods, type SiteItemPage, type SitePriced, type SiteView } from '@webshopify-one/contracts';
import { billTotals } from '@webshopify-one/pos/bill';
import { withTenant, withoutTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { Pictures } from './pictures';
import { parseDetails, parseSlug, slugFrom, slugOfHost, zoneOf } from './site-input';
import { goodsPage, itemPage, missingPage, pricedOrder, robots, sitePage, sitemap, type OrderItem, type PageInput, type PageItem, type SiteLang } from './site-page';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE = 'sites.site.manage';
type Row = Record<string, unknown>;

interface Kept {
  id: string;
  draft: SiteDetails;
  published: SiteDetails | null;
  publishedAt: string | null;
  changed: boolean;
  blocked: string | null;
  ordersOpen: boolean;
}

export interface Visit {
  status: number;
  type: string;
  body: string;
}

/** The shop's own website (ADR-049): what the owner writes, and what a visitor is sent. */
@Injectable()
export class SitesService {
  /** Null until a domain for shop websites is chosen (OD-011): everything works but publishing. */
  private readonly zone: string | null;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly pictures: Pictures,
    config: ConfigService,
  ) {
    this.zone = zoneOf(config.get<string>('SITES_ZONE'));
  }

  // ---- the owner ----------------------------------------------------------------

  async view(ctx: TenantContext): Promise<SiteView> {
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, (tx) => this.viewIn(tx, ctx.orgId));
  }

  async save(ctx: TenantContext, body: Record<string, unknown>): Promise<SiteView> {
    await this.permissions.require(ctx, MANAGE);
    const { value, errors } = parseDetails(body['details']);
    const address = body['slug'] === undefined || body['slug'] === null || body['slug'] === '' ? null : parseSlug(body['slug']);
    if (address && 'message' in address) errors.push(address);
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
    const slug = address && 'slug' in address ? address.slug : null;
    try {
      return await withTenant(this.handle.db, ctx, async (tx) => {
        const before = await this.kept(tx, ctx.orgId, true);
        const had = await this.slug(tx, ctx.orgId);
        const { rows: [row] } = await tx.execute<Row>(sql`INSERT INTO sites.site (org_id, draft) VALUES (${ctx.orgId}, ${JSON.stringify(value)}::jsonb) ON CONFLICT (org_id) DO UPDATE SET draft = excluded.draft, updated_at = now() RETURNING id`);
        if (slug && slug !== had) await tx.execute(sql`INSERT INTO sites.address (slug, org_id) VALUES (${slug}, ${ctx.orgId}) ON CONFLICT (org_id) DO UPDATE SET slug = excluded.slug`);
        await this.audit.record(tx, ctx, { entity: 'site', entityId: row['id'] as string, action: before ? 'update' : 'create', before: before ? { ...before.draft, slug: had } : undefined, after: { ...value, slug: slug ?? had } });
        return this.viewIn(tx, ctx.orgId);
      });
    } catch (error) {
      const constraint = constraintOf(error);
      if (constraint === 'address_pkey') throw new ConflictException({ message: 'Another shop has this address', code: 'SITE_ADDRESS_TAKEN' });
      if (constraint === 'address_stays') throw new ConflictException({ message: 'The address of a published website stays', code: 'SITE_ADDRESS_STAYS' });
      throw error;
    }
  }

  async preview(ctx: TenantContext, lang: unknown): Promise<{ html: string }> {
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const site = (await this.kept(tx, ctx.orgId))?.draft ?? (await this.known(tx, ctx.orgId));
      return { html: sitePage({ site, orders: false, items: await this.shown(tx, ctx.orgId, true), picture: await this.photo(tx, ctx.orgId, true), lang: lang === 'ta' || lang === 'en' ? lang : site.lang, origin: null, listed: false, now: new Date() }) };
    });
  }

  async items(ctx: TenantContext, query: string | undefined): Promise<{ items: SiteItem[] } & SiteCounts> {
    await this.permissions.require(ctx, MANAGE);
    const like = `%${(query ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`;
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT p.id, p.name, p.name_ta, p.hsn_code, p.online_visible, (SELECT min(v.selling_price) FROM catalogue.variant v WHERE v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL) AS price, c.tiny
        FROM catalogue.product p LEFT JOIN sites.picture c ON c.org_id = p.org_id AND c.product_id = p.id AND c.position = 0 WHERE p.org_id = ${ctx.orgId} AND p.deleted_at IS NULL AND (p.name ILIKE ${like} OR p.name_ta ILIKE ${like}) ORDER BY p.name, p.id LIMIT 200`);
      return { ...(await this.counts(tx, ctx.orgId)), items: rows.map((r) => ({ id: r['id'] as string, name: r['name'] as string, nameTa: r['name_ta'] as string | null, price: Number(r['price']), shown: (r['online_visible'] as boolean) && !kept(r), keptOff: kept(r), picture: carried(r['tiny']) })) };
    });
  }

  async show(ctx: TenantContext, body: Record<string, unknown>): Promise<SiteCounts> {
    await this.permissions.require(ctx, MANAGE);
    const { shown, ids, all } = body;
    if (typeof shown !== 'boolean') throw new BadRequestException('shown must be true or false');
    if (all !== true && (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((id) => typeof id !== 'string' || !UUID.test(id)))) throw new BadRequestException('ids must be 1 to 500 product ids');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const which = all === true ? sql`true` : sql`id = ANY(${uuids(ids as string[])})`;
      const { rows: asked } = await tx.execute<Row>(sql`SELECT id, name, name_ta, hsn_code FROM catalogue.product WHERE org_id = ${ctx.orgId} AND deleted_at IS NULL AND online_visible <> ${shown} AND ${which} FOR UPDATE`);
      // All at once leaves them out; one named by itself is refused with the reason.
      const allowed = shown ? asked.filter((r) => !kept(r)) : asked;
      if (all !== true && allowed.length < asked.length) throw new ConflictException({ message: 'Goods of this kind may not stand on a website', code: 'SITE_ITEM_KEPT_OFF', reason: kept(asked.find((r) => kept(r)) as Row) });
      // Counters are not told: what they keep of an item does not change by this (0016).
      const { rows } = await tx.execute<Row>(sql`UPDATE catalogue.product SET online_visible = ${shown}, updated_at = now() WHERE org_id = ${ctx.orgId} AND id = ANY(${uuids(allowed.map((r) => r['id'] as string))}) RETURNING id`);
      if (rows.length) await this.audit.record(tx, ctx, { entity: 'site', entityId: ctx.orgId, action: shown ? 'items_shown' : 'items_hidden', after: { count: rows.length, ids: rows.slice(0, 500).map((r) => r['id']) } });
      return this.counts(tx, ctx.orgId);
    });
  }

  /** The shop's own picture, seen at once as items are. Those of items are the engine's (ADR-054). */
  async setPicture(ctx: TenantContext, file: unknown): Promise<{ picture: string }> {
    await this.permissions.require(ctx, MANAGE);
    // Made outside a transaction: it takes a moment, and may wait for others.
    const [tiny, small, large] = await this.pictures.make(file, ['96x96', '640', '1280']);
    return withTenant(this.handle.db, ctx, async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pictures:${ctx.orgId}`}, 0))`);
      const { rowCount: replaced } = await tx.execute(sql`DELETE FROM sites.picture WHERE org_id = ${ctx.orgId} AND product_id IS NULL`);
      await tx.execute(sql`INSERT INTO sites.picture (org_id, key, width, height, tiny, small, large, created_by) VALUES (${ctx.orgId}, ${randomBytes(16).toString('hex')}, ${large.width}, ${large.height}, ${tiny.file}, ${small.file}, ${large.file}, ${ctx.userId ?? null})`);
      await this.audit.record(tx, ctx, { entity: 'site', entityId: ctx.orgId, action: replaced ? 'picture_replaced' : 'picture_added' });
      return { picture: carried(small.file) as string };
    });
  }

  async dropPicture(ctx: TenantContext): Promise<{ picture: null }> {
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rowCount } = await tx.execute(sql`DELETE FROM sites.picture WHERE org_id = ${ctx.orgId} AND product_id IS NULL`);
      if (rowCount) await this.audit.record(tx, ctx, { entity: 'site', entityId: ctx.orgId, action: 'picture_removed' });
      return { picture: null };
    });
  }

  async publish(ctx: TenantContext): Promise<SiteView> {
    await this.permissions.require(ctx, MANAGE);
    if (!this.zone) throw new ConflictException({ message: 'Shop websites have no address yet', code: 'SITES_NOT_OPEN' });
    return withTenant(this.handle.db, ctx, async (tx) => {
      const site = await this.kept(tx, ctx.orgId, true);
      const slug = await this.slug(tx, ctx.orgId);
      if (!site || !slug) throw new ConflictException({ message: 'Save the website and its address first', code: 'SITE_NOT_READY' });
      if (site.blocked) throw new ConflictException({ message: 'The platform has taken this website down', code: 'SITE_BLOCKED' });
      if (!site.draft.address && !site.draft.phone && !site.draft.whatsapp) throw new ConflictException({ message: 'Visitors need an address or a phone number', code: 'SITE_NO_CONTACT' });
      await tx.execute(sql`UPDATE sites.site SET published = draft, published_at = now(), published_by = ${ctx.userId ?? null} WHERE org_id = ${ctx.orgId}`);
      await this.audit.record(tx, ctx, { entity: 'site', entityId: site.id, action: 'published', after: { slug, ...site.draft } });
      return this.viewIn(tx, ctx.orgId);
    });
  }

  async unpublish(ctx: TenantContext): Promise<SiteView> {
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const { rows: [row] } = await tx.execute<Row>(sql`UPDATE sites.site SET published = NULL, published_at = NULL, published_by = NULL WHERE org_id = ${ctx.orgId} AND published IS NOT NULL RETURNING id`);
      if (row) await this.audit.record(tx, ctx, { entity: 'site', entityId: row['id'] as string, action: 'unpublished' });
      return this.viewIn(tx, ctx.orgId);
    });
  }

  // ---- the visitor ----------------------------------------------------------------

  /** `page` is one of the names the gateway knows; anything else, and any host without a site, is the same 404. */
  async visit(host: string | undefined, page: string): Promise<Visit> {
    const missing: Visit = { status: 404, type: 'text/html', body: missingPage() };
    const slug = slugOfHost(host, this.zone);
    if (!slug || !this.zone || !['root', 'ta', 'en', 'robots.txt', 'sitemap.xml'].includes(page)) return missing;
    const orgId = await this.shopAt(slug);
    if (!orgId) return missing;
    return withTenant(this.handle.db, { orgId }, async (tx) => {
      const kept = await this.kept(tx, orgId);
      const site = kept?.blocked ? null : kept?.published;
      const account = await this.account(tx, orgId);
      if (!site || !account.open) return missing;
      const origin = `https://${slug}.${this.zone}`;
      const listed = !account.demo;
      if (page === 'robots.txt') return { status: 200, type: 'text/plain', body: robots(origin, listed) };
      if (page === 'sitemap.xml') return { status: 200, type: 'application/xml', body: sitemap(origin, site) };
      // The site's first language has one address, the root.
      if (page === site.lang) return missing;
      const lang: SiteLang = page === 'root' ? site.lang : (page as SiteLang);
      return { status: 200, type: 'text/html', body: sitePage({ site, orders: kept?.ordersOpen === true && account.canWrite, items: await this.shown(tx, orgId, false), picture: await this.photo(tx, orgId, false), lang, origin, listed, now: new Date() }) };
    });
  }

  /** `name` is the picture's key and which of its sizes. Only what stands on the page: a hidden item's picture is not handed out. */
  async visitPicture(host: string | undefined, name: string): Promise<Buffer | null> {
    const slug = slugOfHost(host, this.zone);
    const [, key, size] = /^([0-9a-f]{32})-([sl])$/.exec(name) ?? [];
    const orgId = slug && key ? await this.shopAt(slug) : undefined;
    if (!orgId) return null;
    return withTenant(this.handle.db, { orgId }, async (tx) => {
      const { rows: [r] } = await tx.execute<Row>(sql`
        SELECT ${size === 's' ? sql`c.small` : sql`c.large`} AS file, c.product_id, p.name, p.name_ta, p.hsn_code, p.online_visible AND p.deleted_at IS NULL AS visible
        FROM sites.picture c JOIN sites.site s ON s.org_id = c.org_id AND s.published IS NOT NULL AND s.blocked_at IS NULL LEFT JOIN catalogue.product p ON p.org_id = c.org_id AND p.id = c.product_id
        WHERE c.org_id = ${orgId} AND c.key = ${key}`);
      if (!r?.['file'] || (r['product_id'] !== null && (!r['visible'] || kept(r))) || !(await this.account(tx, orgId)).open) return null;
      return r['file'] as Buffer;
    });
  }

  /** One item with all its pictures, named by any of them; null for whatever does not stand on the page. */
  async visitItem(host: string | undefined, key: string, lang: string): Promise<SiteItemPage | null> {
    const slug = slugOfHost(host, this.zone);
    const orgId = slug && /^[0-9a-f]{32}$/.test(key) && (lang === 'ta' || lang === 'en') ? await this.shopAt(slug) : undefined;
    if (!orgId) return null;
    return withTenant(this.handle.db, { orgId }, async (tx) => {
      const found = await this.kept(tx, orgId);
      if (!found?.published || found.blocked || !(await this.account(tx, orgId)).open) return null;
      const { rows } = await tx.execute<Row>(sql`
        SELECT i.key, i.width, i.height, i.large IS NOT NULL AS large, p.name, p.name_ta, p.hsn_code, u.name AS unit, u.name_ta AS unit_ta, v.selling_price, v.mrp
        FROM sites.picture this JOIN catalogue.product p ON p.org_id = this.org_id AND p.id = this.product_id AND p.online_visible AND p.deleted_at IS NULL
        JOIN LATERAL (SELECT * FROM catalogue.variant v WHERE v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL ORDER BY v.id LIMIT 1) v ON true
        JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id) JOIN sites.picture i ON i.org_id = p.org_id AND i.product_id = p.id
        WHERE this.org_id = ${orgId} AND this.key = ${key} ORDER BY i.position`);
      const [r] = rows;
      if (!r || kept(r)) return null;
      const pictures = rows.map((p) => ({ small: `/p/${p['key'] as string}-s.webp`, large: p['large'] ? `/p/${p['key'] as string}-l.webp` : null, width: p['width'] as number, height: p['height'] as number }));
      return itemPage(found.published, { name: r['name'] as string, nameTa: r['name_ta'] as string | null, unit: r['unit'] as string, unitTa: r['unit_ta'] as string | null, price: Number(r['selling_price']), mrp: r['mrp'] === null ? null : Number(r['mrp']) }, lang as SiteLang, pictures);
    });
  }

  /** What can be ordered here now; null where no orders are taken: closed by the shop, or its account has run out. */
  async visitGoods(host: string | undefined, lang: string): Promise<SiteGoods | null> {
    return this.ordering(host, lang, async (tx, orgId, site, l) => goodsPage(site, await this.orderable(tx, orgId), l));
  }

  /** Quantities as a visitor wrote them, priced as the counter would (one arithmetic, libs/domain/pos). Nothing is kept. */
  async visitPrice(host: string | undefined, lang: string, body: unknown): Promise<SitePriced | null> {
    const asked = (body as { lines?: unknown } | undefined)?.lines;
    if (!Array.isArray(asked) || asked.length > SITE_ITEMS_MAX) throw new BadRequestException('lines must be a list');
    return this.ordering(host, lang, async (tx, orgId, site, l) => pricedOrder(site, await this.orderable(tx, orgId), l, asked, (lines) => billTotals(lines, false)));
  }

  private async ordering<T>(host: string | undefined, lang: string, work: (tx: Tx, orgId: string, site: SiteDetails, lang: SiteLang) => Promise<T>): Promise<T | null> {
    const slug = slugOfHost(host, this.zone);
    const orgId = slug && (lang === 'ta' || lang === 'en') ? await this.shopAt(slug) : undefined;
    if (!orgId) return null;
    return withTenant(this.handle.db, { orgId }, async (tx) => {
      const found = await this.kept(tx, orgId);
      if (!found?.published || found.blocked || !found.ordersOpen) return null;
      const account = await this.account(tx, orgId);
      return account.open && account.canWrite ? work(tx, orgId, found.published, lang as SiteLang) : null;
    });
  }

  /** The items of the page with what an order needs of them. */
  private async orderable(tx: Tx, orgId: string): Promise<OrderItem[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT v.id, p.name, p.name_ta, p.hsn_code, c.name AS "group", c.name_ta AS group_ta, u.name AS unit, u.name_ta AS unit_ta, u.decimals, v.selling_price, v.mrp
      FROM catalogue.product p JOIN catalogue.variant v ON v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL
      JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id) LEFT JOIN catalogue.category c ON c.org_id = p.org_id AND c.id = p.category_id AND c.deleted_at IS NULL
      WHERE p.org_id = ${orgId} AND p.online_visible AND p.deleted_at IS NULL ORDER BY c.id IS NULL, c.sort, c.name, p.name, v.id`);
    return rows.filter((r) => !kept(r)).slice(0, SITE_ITEMS_MAX).map((r) => ({
      id: r['id'] as string, name: r['name'] as string, nameTa: r['name_ta'] as string | null, group: r['group'] as string | null, groupTa: r['group_ta'] as string | null,
      unit: r['unit'] as string, unitTa: r['unit_ta'] as string | null, decimals: r['decimals'] as number, price: Number(r['selling_price']), mrp: r['mrp'] === null ? null : Number(r['mrp']),
    }));
  }

  private shopAt(slug: string): Promise<string | undefined> {
    return withoutTenant(this.handle.db, async (tx) => {
      await tx.execute(sql`SELECT set_config('app.site_slug', ${slug}, true)`);
      const { rows: [row] } = await tx.execute<Row>(sql`SELECT org_id FROM sites.address WHERE slug = ${slug}`);
      return row?.['org_id'] as string | undefined;
    });
  }

  // ---- inside a transaction -----------------------------------------------------------

  private async viewIn(tx: Tx, orgId: string): Promise<SiteView> {
    const kept = await this.kept(tx, orgId);
    const details = kept?.draft ?? (await this.known(tx, orgId));
    return {
      zone: this.zone,
      slug: (await this.slug(tx, orgId)) ?? (kept ? null : slugFrom(details.name)),
      saved: kept !== null,
      details,
      publishedAt: kept?.publishedAt ?? null,
      changed: kept?.changed ?? false,
      blocked: kept?.blocked ?? null,
      demo: (await this.account(tx, orgId)).demo,
      items: await this.counts(tx, orgId),
      picture: carried((await tx.execute<Row>(sql`SELECT small FROM sites.picture WHERE org_id = ${orgId} AND product_id IS NULL`)).rows[0]?.['small']),
    };
  }

  private async kept(tx: Tx, orgId: string, lock = false): Promise<Kept | null> {
    const { rows: [r] } = await tx.execute<Row>(sql`SELECT id, draft, published, published_at, published IS NOT NULL AND published <> draft AS changed, blocked_reason, orders_open FROM sites.site WHERE org_id = ${orgId} ${lock ? sql`FOR UPDATE` : sql``}`);
    if (!r) return null;
    return { id: r['id'] as string, draft: r['draft'] as SiteDetails, published: r['published'] as SiteDetails | null, publishedAt: r['published_at'] ? new Date(r['published_at'] as string).toISOString() : null, changed: r['changed'] as boolean, blocked: r['blocked_reason'] as string | null, ordersOpen: r['orders_open'] as boolean };
  }

  private async slug(tx: Tx, orgId: string): Promise<string | null> {
    const { rows: [r] } = await tx.execute<Row>(sql`SELECT slug FROM sites.address WHERE org_id = ${orgId}`);
    return (r?.['slug'] as string | undefined) ?? null;
  }

  /** A first draft out of what the shop has told already. Phone numbers are not among it: making one public is the owner's own act. */
  private async known(tx: Tx, orgId: string): Promise<SiteDetails> {
    const { rows: [o] } = await tx.execute<Row>(sql`
      SELECT o.trade_name, o.trade_name_ta, o.default_language, (SELECT b.address FROM core.branch b WHERE b.org_id = o.id AND b.status = 'open' ORDER BY b.created_at, b.id LIMIT 1) AS address
      FROM core.organisation o WHERE o.id = ${orgId}`);
    const a = (o['address'] ?? {}) as Record<string, string | undefined>;
    const day = { open: '09:00', close: '21:00' };
    return {
      lang: o['default_language'] === 'en' ? 'en' : 'ta',
      name: (o['trade_name'] as string).slice(0, 80),
      nameTa: (o['trade_name_ta'] as string | null)?.slice(0, 80) ?? null,
      about: null,
      aboutTa: null,
      address: [a['line1'], a['line2'], [a['city'], a['pincode']].filter(Boolean).join(' ')].filter(Boolean).join('\n').slice(0, 300) || null,
      addressTa: null,
      phone: null,
      whatsapp: null,
      hours: [day, day, day, day, day, day, day],
      hoursNote: null,
      hoursNoteTa: null,
      showPrices: true,
    };
  }

  private async counts(tx: Tx, orgId: string): Promise<SiteCounts> {
    const { rows } = await tx.execute<Row>(sql`SELECT name, name_ta, hsn_code, online_visible FROM catalogue.product WHERE org_id = ${orgId} AND deleted_at IS NULL`);
    const free = rows.filter((r) => !kept(r));
    return { shown: free.filter((r) => r['online_visible']).length, all: rows.length, keptOff: rows.length - free.length };
  }

  /**
   * What a visitor may know of an item, and nothing more: no cost price, no stock, no code. Looked at each time for what
   * may not be shown, as an item can get another name or code after it was chosen.
   */
  private async shown(tx: Tx, orgId: string, preview: boolean): Promise<PageItem[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT p.name, p.name_ta, p.hsn_code, c.name AS "group", c.name_ta AS group_ta, u.name AS unit, u.name_ta AS unit_ta, v.selling_price, v.mrp, i.key, ${preview ? sql`i.tiny` : sql`NULL`} AS tiny
      FROM catalogue.product p
      JOIN catalogue.variant v ON v.org_id = p.org_id AND v.product_id = p.id AND v.deleted_at IS NULL
      JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id)
      LEFT JOIN catalogue.category c ON c.org_id = p.org_id AND c.id = p.category_id AND c.deleted_at IS NULL
      LEFT JOIN sites.picture i ON i.org_id = p.org_id AND i.product_id = p.id AND i.position = 0
      WHERE p.org_id = ${orgId} AND p.online_visible AND p.deleted_at IS NULL
      ORDER BY c.id IS NULL, c.sort, c.name, p.name, v.id`);
    // The preview is shut in and can fetch nothing: it carries its pictures, the first of them.
    let carry = PREVIEW_PICTURES;
    const picture = (r: Row): string | null => (!r['key'] ? null : preview ? (carry-- > 0 ? carried(r['tiny']) : null) : `/p/${r['key'] as string}-s.webp`);
    return rows.filter((r) => !kept(r)).slice(0, SITE_ITEMS_MAX).map((r) => ({ name: r['name'] as string, nameTa: r['name_ta'] as string | null, group: r['group'] as string | null, groupTa: r['group_ta'] as string | null, unit: r['unit'] as string, unitTa: r['unit_ta'] as string | null, price: Number(r['selling_price']), mrp: r['mrp'] === null ? null : Number(r['mrp']), picture: picture(r) }));
  }

  private async photo(tx: Tx, orgId: string, preview: boolean): Promise<PageInput['picture']> {
    const { rows: [r] } = await tx.execute<Row>(sql`SELECT key, width, height, ${preview ? sql`small` : sql`NULL`} AS small FROM sites.picture WHERE org_id = ${orgId} AND product_id IS NULL`);
    if (!r) return null;
    const at = (size: 's' | 'l') => `/p/${r['key'] as string}-${size}.webp`;
    return { small: preview ? (carried(r['small']) as string) : at('s'), large: preview ? null : at('l'), width: r['width'] as number, height: r['height'] as number };
  }

  /** A demo's site closes with the demo. A paid shop's stays up while its account is read-only: its customers are not made to pay for a late payment. */
  private async account(tx: Tx, orgId: string): Promise<{ demo: boolean; open: boolean; canWrite: boolean }> {
    const { rows: [r] } = await tx.execute<Row>(sql`
      SELECT o.status, s.kind, s.period_end, s.access_until FROM core.organisation o
      LEFT JOIN LATERAL (SELECT kind, period_end, access_until FROM core.subscription WHERE org_id = o.id ORDER BY (status = 'active') DESC, created_at DESC LIMIT 1) s ON true
      WHERE o.id = ${orgId}`);
    const demo = r?.['kind'] !== 'paid';
    const access = r?.['kind'] ? accountAccess({ kind: r['kind'] as 'demo' | 'paid', periodEnd: new Date(r['period_end'] as string), accessUntil: new Date(r['access_until'] as string) }) : null;
    return { demo, open: (r?.['status'] === 'active' || r?.['status'] === 'read_only') && (!demo || access?.canWrite === true), canWrite: access?.canWrite === true };
  }
}

/** Items whose picture the preview carries: some 3 kB each. */
const PREVIEW_PICTURES = 60;
const carried = (file: unknown): string | null => (Buffer.isBuffer(file) ? `data:image/webp;base64,${file.toString('base64')}` : null);
const kept = (r: Row) => keptOffSite({ name: r['name'] as string, nameTa: r['name_ta'] as string | null, hsnCode: r['hsn_code'] as string | null });
/** Checked or made by the database before: nothing but ids gets here. */
const uuids = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

/** The database's name for the rule that was broken, wherever in the chain of causes it stands. */
function constraintOf(error: unknown): string | undefined {
  for (let e = error as { constraint?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) if (e.constraint) return e.constraint;
  return undefined;
}
