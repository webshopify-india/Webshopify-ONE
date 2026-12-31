import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { I18nService } from './core/i18n.service';
import { LostPage } from './core/lost';

@Component({
  selector: 'ws-root',
  imports: [RouterOutlet],
  template: `
    @if (lost.url(); as url) {
      <div class="lost ws-banner ws-banner--error" role="alert" data-testid="lost">
        <span>{{ i18n.t('lost.text') }}</span>
        <button type="button" class="ws-btn ws-btn--primary" (click)="again(url)">{{ i18n.t('lost.again') }}</button>
      </div>
    }
    @if (lost.stillSignedIn()) { <div class="lost ws-banner ws-banner--error" role="alert" data-testid="still-signed-in">{{ i18n.t('lost.stillSignedIn') }}</div> }
    <router-outlet />
  `,
  styles: `.lost { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin: var(--space-4); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  protected readonly lost = inject(LostPage);
  protected readonly i18n = inject(I18nService);
  private readonly page = inject(DOCUMENT);

  /** From the server again: a part of the program that did not arrive is not asked for a second time otherwise. */
  protected again(url: string): void {
    if (this.page.location.pathname + this.page.location.search === url) this.page.location.reload();
    else this.page.location.assign(url);
  }
}
