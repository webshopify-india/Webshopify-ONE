import { Body, Controller, Delete, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../auth/public.decorator';
import { AllowWhenReadOnly } from '../subscriptions/allow-read-only.decorator';
import { requireTenant } from '../tenant/tenant-context';
import { Pictures } from './pictures';
import { PAGE_POLICY } from './site-page';
import { SitesService } from './sites.service';

/** The owner's side of the shop's website. */
@Controller('site')
export class SiteController {
  constructor(private readonly sites: SitesService) {}

  @Get()
  view() {
    return this.sites.view(requireTenant());
  }

  @Put()
  save(@Body() body: Record<string, unknown> | undefined) {
    return this.sites.save(requireTenant(), body ?? {});
  }

  /** The page as it would be with what is saved now: { html }. */
  @Get('preview')
  preview(@Query('lang') lang?: string) {
    return this.sites.preview(requireTenant(), lang);
  }

  @Get('items')
  items(@Query('q') q?: string) {
    return this.sites.items(requireTenant(), q);
  }

  /** Body: { shown: boolean, ids: [...] } or { shown: boolean, all: true }. */
  @Put('items')
  show(@Body() body: Record<string, unknown> | undefined) {
    return this.sites.show(requireTenant(), body ?? {});
  }

  /** The body is the picture itself. */
  @Put('picture')
  setPicture(@Body() file: unknown) {
    return this.sites.setPicture(requireTenant(), file);
  }

  @Delete('picture')
  dropPicture() {
    return this.sites.dropPicture(requireTenant());
  }

  @Post('publish')
  @HttpCode(200)
  publish() {
    return this.sites.publish(requireTenant());
  }

  /** Taking the site down works in a read-only account as well. */
  @AllowWhenReadOnly()
  @Post('unpublish')
  @HttpCode(200)
  unpublish() {
    return this.sites.unpublish(requireTenant());
  }
}

/** What visitors are sent. The gateway leads the hosts of the shops' zone here; the host says which shop. */
@Controller('site-page')
export class SitePageController {
  constructor(private readonly sites: SitesService) {}

  /** What the engine writes on an item's own page (ADR-054). The gateway leads nobody here. */
  @Public()
  @AllowWhenReadOnly()
  @Get('item/:lang/:key')
  async item(@Param('lang') lang: string, @Param('key') key: string, @Req() request: FastifyRequest) {
    const found = await this.sites.visitItem(request.headers.host, key, lang);
    if (!found) throw new NotFoundException('Not found');
    return found;
  }

  /** Kept by browsers for a day: the name belongs to one picture for ever, and one taken down should be gone before long. */
  @Public()
  @AllowWhenReadOnly()
  @Get('p/:name')
  async picture(@Param('name') name: string, @Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const file = await this.sites.visitPicture(request.headers.host, name);
    void reply
      .status(file ? 200 : 404)
      .header('content-type', file ? 'image/webp' : 'text/plain; charset=utf-8')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', file ? 'public, max-age=86400, immutable' : 'no-store')
      .send(file ?? 'Not found');
  }

  @Public()
  @AllowWhenReadOnly()
  @Get(':page')
  async page(@Param('page') page: string, @Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const found = await this.sites.visit(request.headers.host, page);
    void reply
      .status(found.status)
      .header('content-type', `${found.type}; charset=utf-8`)
      .header('content-security-policy', PAGE_POLICY)
      .header('x-content-type-options', 'nosniff')
      .header('referrer-policy', 'strict-origin-when-cross-origin')
      // A price or an item changed by the shop is seen within a minute (AC-STORE-001).
      .header('cache-control', found.status === 200 ? 'public, max-age=60' : 'no-store')
      .send(found.body);
  }
}

@Module({ controllers: [SiteController, SitePageController], providers: [SitesService, Pictures] })
export class SitesModule {}
