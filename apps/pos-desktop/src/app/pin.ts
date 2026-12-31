import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, OnInit, inject, input, output, signal, viewChild } from '@angular/core';
import { posDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import type { Person, PinResult } from '../../counter/contract';
import { indianTime } from './time';

/** Who is it? The arrows choose the person, the digits go into the one field, Enter asks. */
@Component({
  selector: 'ws-pin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  templateUrl: './pin.html',
  styleUrls: ['./setup.scss', './pin.scss'],
})
export class PinPage implements OnInit {
  readonly lang = input.required<Lang>();
  readonly people = input.required<Person[]>();
  readonly heading = input.required<string>();
  readonly text = input.required<string>();
  /** Where Esc leads back; the lock has no way around it. */
  readonly canLeave = input(false);
  readonly check = input.required<(id: string, pin: string) => Promise<PinResult>>();
  /** Whoever was here last is most likely here again. */
  readonly first = input<string | null>(null);
  readonly passed = output<string>();
  readonly closed = output<void>();
  private readonly page = inject(DOCUMENT);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('pin');
  protected readonly at = signal(0);
  protected readonly busy = signal(false);
  protected readonly told = signal<{ key: string; time: string } | null>(null);

  protected t = (key: string, params?: Record<string, string | number>) => translate(posDictionaries, this.lang(), key, params);

  ngOnInit(): void {
    this.at.set(Math.max(0, this.people().findIndex((p) => p.id === this.first())));
    setTimeout(() => this.focus());
  }

  protected key(event: KeyboardEvent): void {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (by) this.pick(Math.max(0, Math.min(this.people().length - 1, this.at() + by)));
    else if (event.key === 'Escape' && this.canLeave()) this.closed.emit();
    // The keys of the bill behind this page do nothing here, nor in the browser underneath.
    else if (!/^F\d+$/.test(event.key)) return;
    event.preventDefault();
  }

  protected pick(i: number): void {
    this.at.set(i);
    this.told.set(null);
    this.empty();
  }

  protected async enter(): Promise<void> {
    const person = this.people()[this.at()];
    const field = this.field()?.nativeElement;
    if (!person || !field || this.busy()) return;
    const pin = field.value.trim();
    this.empty();
    if (!pin) return;
    this.busy.set(true);
    // Gone while it is looked at: the same words again are a new answer.
    this.told.set(null);
    try {
      const { answer, until } = await this.check()(person.id, pin);
      if (answer === 'ok') return this.passed.emit(person.id);
      this.told.set({ key: `pin.${answer}`, time: until ? indianTime(until) : '' });
    } catch {
      this.told.set({ key: 'stopped', time: '' });
    } finally {
      this.busy.set(false);
      this.focus();
    }
  }

  private empty(): void {
    const field = this.field()?.nativeElement;
    if (field) field.value = '';
    this.focus();
  }

  private focus(): void {
    this.page.defaultView?.setTimeout(() => this.field()?.nativeElement.focus());
  }
}
