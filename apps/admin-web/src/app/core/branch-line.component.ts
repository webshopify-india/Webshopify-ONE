import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { BranchStore } from './branch.store';
import { I18nService } from './i18n.service';

/**
 * One line that says which branch a screen is about. Shown only to a person who
 * works at more than one branch: in a shop with one branch there is nothing to
 * say. Without `branchId` it names the working branch; with it, the branch a
 * document belongs to (a count, a purchase bill), which may be another one or a
 * closed one.
 */
@Component({
  selector: 'ws-branch-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown(); as b) {
      <p class="branch-line" data-testid="branch-line">
        <span class="branch-line__label">{{ i18n.t('branch.label') }}</span>
        <strong>{{ store.nameOf(b) }}</strong>
        @if (b.status === 'closed') {
          <span class="ws-pill">{{ i18n.t('branches.closed') }}</span>
        }
      </p>
    }
  `,
  styles: `
    :host { display: block; }
    .branch-line { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; margin: 0 0 var(--space-3); font-size: 14px; line-height: 20px; }
    .branch-line__label { color: var(--ink-muted); }
  `,
})
export class BranchLineComponent {
  protected readonly i18n = inject(I18nService);
  protected readonly store = inject(BranchStore);
  /** The branch of the document on screen; leave out for the working branch. */
  readonly branchId = input<string | null | undefined>(undefined);

  protected readonly shown = computed(() => {
    if (this.store.branches().length < 2) return null;
    const id = this.branchId();
    return id ? (this.store.branches().find((b) => b.id === id) ?? null) : this.store.several() ? this.store.current() : null;
  });
}
