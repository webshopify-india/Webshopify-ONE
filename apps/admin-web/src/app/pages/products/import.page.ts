import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiMessage } from '@webshopify-one/i18n';
import { IMPORT_COLUMNS, csvToObjects, mapHeaders, parseImportRows, type ImportRowError } from '@webshopify-one/catalogue/import';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import type { ImportReport, TaxClassView, Unit } from './catalogue.types';

const BATCH = 500;
const PREVIEW = 10;

@Component({
  selector: 'ws-import-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('import.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('import.subtitle') }}</p>
      </header>

      <section class="ws-card ws-stack">
        <div class="ws-row">
          <a class="ws-btn ws-btn--secondary" href="samples/catalogue-sample.csv" download>{{ t('import.sample') }}</a>
          <a class="ws-btn ws-btn--ghost" routerLink="/app/products">{{ t('products.title') }}</a>
        </div>
        <p class="ws-help">{{ t('import.columns') }}</p>
        <div class="ws-field">
          <label class="ws-label" for="csv">{{ t('import.choose') }}</label>
          <input id="csv" class="ws-input file" type="file" accept=".csv,text/csv" (change)="choose($event)" />
        </div>
      </section>

      @if (notice(); as n) {
        <div class="ws-banner" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'" [class.ws-banner--info]="n.kind === 'info'">{{ n.text }}</div>
      }

      @if (rows().length) {
        <section class="ws-card ws-stack">
          <div class="ws-row ws-row--between">
            <strong>{{ t('import.rows', { count: rows().length }) }}</strong>
            <div class="ws-row">
              <button type="button" class="ws-btn ws-btn--secondary" (click)="check()" [disabled]="busy()">{{ busy() && stage() === 'checking' ? t('import.checking') : t('import.check') }}</button>
              <button type="button" class="ws-btn ws-btn--primary" (click)="run()" [disabled]="busy() || stage() !== 'ok'">{{ t('import.run') }}</button>
            </div>
          </div>
          @if (unknownHeaders().length) { <p class="ws-help">{{ t('import.unknownHeaders', { headers: unknownHeaders().join(', ') }) }}</p> }

          @if (errors().length) {
            <div class="ws-table-wrap">
              <table class="ws-table">
                <thead><tr><th scope="col">{{ t('import.row') }}</th><th scope="col">{{ t('import.field') }}</th><th scope="col">{{ t('import.problem') }}</th></tr></thead>
                <tbody>
                  @for (e of errors(); track $index) {
                    <tr><td class="num">{{ e.row }}</td><td>{{ e.field }}</td><td>{{ e.code === 'ABOVE_MRP' ? t('products.error.ABOVE_MRP') : said(e.message) }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <p class="ws-help">{{ t('import.preview', { count: preview().length }) }}</p>
            <div class="ws-table-wrap">
              <table class="ws-table">
                <thead><tr>@for (c of columns; track c) { <th scope="col">{{ c }}</th> }</tr></thead>
                <tbody>
                  @for (r of preview(); track $index) {
                    <tr>@for (c of columns; track c) { <td>{{ r[c] ?? '' }}</td> }</tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: `
    .file { padding: 8px var(--space-3); }
  `,
})
export class ImportPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);

  protected readonly columns = IMPORT_COLUMNS;
  protected readonly rows = signal<Record<string, string>[]>([]);
  protected readonly preview = signal<Record<string, string>[]>([]);
  protected readonly unknownHeaders = signal<string[]>([]);
  protected readonly errors = signal<ImportRowError[]>([]);
  protected readonly busy = signal(false);
  /** loaded → checking → ok | errors → done */
  protected readonly stage = signal<'idle' | 'loaded' | 'checking' | 'ok' | 'errors' | 'done'>('idle');
  protected readonly notice = signal<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  private units: Unit[] = [];
  private taxClasses: TaxClassView[] = [];

  /** The rows are checked here before the API sees them, in the same English sentences. */
  protected said(message: string): string {
    return apiMessage(this.i18n.lang(), message) ?? message;
  }
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  async ngOnInit(): Promise<void> {
    try {
      [this.units, this.taxClasses] = await Promise.all([this.api.get<Unit[]>('/catalogue/units'), this.api.get<TaxClassView[]>('/catalogue/tax-classes')]);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    }
  }

  protected async choose(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    const { headers, rows } = csvToObjects(text);
    const { mapping, unknown } = mapHeaders(headers);
    // Preview in the canonical columns so the person sees what the import will read.
    const canonical = rows.map((r) => {
      const out: Record<string, string> = {};
      for (const [h, c] of Object.entries(mapping)) if (r[h] !== undefined && r[h] !== '') out[c] = r[h];
      return out;
    });
    this.rows.set(canonical);
    this.preview.set(canonical.slice(0, PREVIEW));
    this.unknownHeaders.set(unknown);
    this.errors.set([]);
    this.notice.set(null);
    this.stage.set('loaded');
  }

  /** Local validation first (same rules as the API), then the API checks each batch against the database. */
  protected async check(): Promise<void> {
    this.busy.set(true);
    this.stage.set('checking');
    this.notice.set(null);
    try {
      const local = parseImportRows(this.rows(), {
        unitCodes: new Set(this.units.map((u) => u.code.toUpperCase())),
        unitDecimals: new Map(this.units.map((u) => [u.code.toUpperCase(), u.decimals])),
        taxClassCodes: new Set(this.taxClasses.map((c) => c.code.toUpperCase())),
      });
      const errors = [...local.errors];
      if (errors.length === 0) {
        for (let start = 0; start < this.rows().length; start += BATCH) {
          const report = await this.api.post<ImportReport>('/catalogue/products/import', { mode: 'validate', rows: this.rows().slice(start, start + BATCH) });
          errors.push(...report.errors.map((e) => ({ ...e, row: e.row + start })));
        }
      }
      errors.sort((a, b) => a.row - b.row);
      this.errors.set(errors);
      if (errors.length) {
        this.stage.set('errors');
        this.notice.set({ kind: 'error', text: this.t('import.errors', { count: errors.length }) });
      } else {
        this.stage.set('ok');
        this.notice.set({ kind: 'info', text: this.t('import.ok', { count: this.rows().length }) });
      }
    } catch (error) {
      this.stage.set('loaded');
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  protected async run(): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    let created = 0;
    let updated = 0;
    try {
      for (let start = 0; start < this.rows().length; start += BATCH) {
        const report = await this.api.post<ImportReport>('/catalogue/products/import', { mode: 'commit', rows: this.rows().slice(start, start + BATCH) });
        if (report.errors.length) {
          this.errors.set(report.errors.map((e) => ({ ...e, row: e.row + start })));
          this.stage.set('errors');
          this.notice.set({ kind: 'error', text: this.t('import.errors', { count: report.errors.length }) });
          return;
        }
        created += report.created;
        updated += report.updated;
      }
      this.stage.set('done');
      this.notice.set({ kind: 'success', text: this.t('import.done', { created, updated }) });
    } catch (error) {
      this.stage.set('ok');
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'ACCOUNT_READ_ONLY') return this.t('account.readOnlyAction');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('errors.forbidden');
      const known = apiMessage(this.i18n.lang(), error.message);
      if (known) return known;
    }
    return this.t('errors.generic');
  }
}
