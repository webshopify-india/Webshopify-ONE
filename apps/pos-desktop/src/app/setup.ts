import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { CounterBridge, PrinterChoice } from '../../counter/contract';
import { drawReceipt } from './draw';

type Kind = 'none' | 'windows' | 'network';

/** Where receipts go. Tab and the arrow keys are enough; Enter saves, Esc goes back to the bill, which has waited. */
@Component({
  selector: 'ws-printer-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': '$event.preventDefault(); closed.emit()' },
  templateUrl: './setup.html',
  styleUrl: './setup.scss',
})
export class PrinterSetup implements OnInit {
  readonly lang = input.required<Lang>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly counter = this.page.defaultView?.counter as CounterBridge;
  protected readonly kinds: readonly Kind[] = ['windows', 'network', 'none'];
  protected readonly papers = [80, 58] as const;

  protected readonly ready = signal(false);
  protected readonly installed = signal<string[] | null>(null);
  protected readonly kind = signal<Kind | null>(null);
  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly paper = signal<PrinterChoice['paper']>(80);
  /** A printer named at the start of the program, which this page cannot name. */
  protected readonly other = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ error: boolean; key: string } | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);

  async ngOnInit(): Promise<void> {
    try {
      const { printer, installed } = await this.counter.setup();
      const [, how, rest] = /^(\w+):(.*)$/.exec(printer.address ?? '') ?? [];
      this.kind.set(printer.address === null ? 'none' : how === 'queue' ? 'windows' : how === 'tcp' ? 'network' : null);
      if (how === 'queue') this.name.set(rest);
      else if (how === 'tcp') this.address.set(rest);
      else this.other.set(printer.address);
      this.paper.set(printer.paper);
      // A printer that Windows has lost stays on the list, or the page would show another one as chosen.
      this.installed.set(installed && how === 'queue' && !installed.includes(rest) ? [rest, ...installed] : installed);
      this.lost = installed && how === 'queue' && !installed.includes(rest) ? rest : null;
      this.ready.set(true);
      setTimeout(() => (this.page.querySelector<HTMLInputElement>('ws-printer-setup input:checked') ?? this.page.querySelector<HTMLInputElement>('ws-printer-setup input'))?.focus());
    } catch {
      this.told.set({ error: true, key: 'stopped' });
    }
  }

  private lost: string | null = null;
  protected shown = (name: string) => (name === this.lost ? this.t('setup.missing', { name }) : name);

  protected choose(kind: Kind): void {
    this.kind.set(kind);
    this.told.set(null);
  }

  protected async save(test: boolean): Promise<void> {
    const kind = this.kind();
    if (this.busy() || !this.ready()) return;
    const typed = this.address().trim();
    if (kind === null || (kind === 'windows' && !this.name())) return this.told.set({ error: true, key: 'setup.choose' });
    this.busy.set(true);
    this.told.set(null);
    try {
      const address = kind === 'none' ? null : kind === 'windows' ? `queue:${this.name()}` : `tcp:${typed}`;
      if (!(await this.counter.usePrinter({ address, paper: this.paper() }))) return this.told.set({ error: true, key: 'setup.wrong' });
      this.other.set(null);
      if (!test || kind === 'none') return this.told.set({ error: false, key: 'setup.saved' });
      const { rows, dots } = await this.counter.testPage(this.lang());
      const went = await this.counter.printTest(this.lang(), rows && (await drawReceipt(rows, dots)));
      this.told.set({ error: !went, key: went ? 'setup.printed' : 'setup.failed' });
    } catch (error) {
      console.error(error);
      this.told.set({ error: true, key: 'stopped' });
    } finally {
      this.busy.set(false);
    }
  }
}
