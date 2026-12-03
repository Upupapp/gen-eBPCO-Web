import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { Tenant } from '../../../core/api/platform.api';
import { Icon } from '../../../shared/icon/icon';
import { PlatformStore, provisionCommand } from '../platform-store';

type Step = 0 | 1 | 2 | 3;

/** "City of Naga" → "naga"; "Municipality of San Jose" → "san-jose". A suggestion only. */
export function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(city|municipality|province)\s+of\s+/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/** Lowercase letters, digits and single hyphens, starting with a letter. */
export const SLUG_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/**
 * Reserving a municipality, one step at a time: who it is, its address and
 * plan, a review — then what happens next. Exactly the fields the API takes
 * (name, PSGC code, subdomain, plan); nothing it cannot store is asked for.
 *
 * The last step does not say "created": reserving writes the registry row
 * only, and the tenant answers nothing until an operator builds its schema
 * with the command shown (see PlatformConsole).
 */
@Component({
  selector: 'app-platform-tenant-new',
  imports: [FormsModule, RouterLink, Icon],
  templateUrl: './tenant-new.html',
  styleUrl: './tenant-new.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformTenantNew {
  protected readonly store = inject(PlatformStore);

  protected readonly steps = ['Municipality', 'Address and plan', 'Review'];
  protected readonly step = signal<Step>(0);
  protected readonly tried = signal(false);

  protected readonly name = signal('');
  protected readonly psgc = signal('');
  protected readonly slug = signal('');
  /** Set once the owner types a subdomain, so the name stops overwriting it. */
  private readonly slugEdited = signal(false);
  protected readonly plan = signal('standard');

  protected readonly reserved = signal<Tenant | null>(null);
  protected readonly copied = signal(false);

  protected readonly nameProblem = computed(() =>
    this.name().trim().length < 3 ? 'Enter the municipality’s official name.' : null,
  );
  protected readonly psgcProblem = computed(() => {
    const code = this.psgc().trim();
    if (code === '') return 'Enter its PSGC code.';
    return /^\d+$/.test(code) ? null : 'A PSGC code is digits only.';
  });
  protected readonly slugProblem = computed(() => {
    const slug = this.slug().trim();
    if (slug === '') return 'Choose a subdomain.';
    if (slug.length < 2 || slug.length > 40) return 'Use 2 to 40 characters.';
    return SLUG_PATTERN.test(slug)
      ? null
      : 'Use lowercase letters, numbers and single hyphens, starting with a letter.';
  });
  protected readonly planProblem = computed(() => (this.plan().trim() === '' ? 'Enter the plan.' : null));

  protected readonly stepValid = computed(() => {
    switch (this.step()) {
      case 0:
        return !this.nameProblem() && !this.psgcProblem();
      case 1:
        return !this.slugProblem() && !this.planProblem();
      default:
        return true;
    }
  });

  protected readonly command = computed(() => {
    const t = this.reserved();
    return t ? provisionCommand(t) : '';
  });

  protected setName(value: string): void {
    this.name.set(value);
    if (!this.slugEdited()) this.slug.set(suggestSlug(value));
  }

  protected setSlug(value: string): void {
    this.slugEdited.set(true);
    this.slug.set(value.toLowerCase());
  }

  protected next(): void {
    this.tried.set(true);
    if (!this.stepValid()) return;
    this.tried.set(false);
    this.step.set(Math.min(this.step() + 1, 2) as Step);
  }

  protected back(): void {
    this.tried.set(false);
    this.step.set(Math.max(this.step() - 1, 0) as Step);
  }

  protected goTo(step: number): void {
    // Only back to a step already done, never past one still to fill in.
    if (step < this.step()) this.step.set(step as Step);
  }

  protected async reserve(): Promise<void> {
    const tenant = await this.store.reserve({
      slug: this.slug().trim(),
      psgcCode: this.psgc().trim(),
      displayName: this.name().trim(),
      plan: this.plan().trim() || 'standard',
    });
    if (tenant) {
      this.reserved.set(tenant);
      this.step.set(3);
    }
  }

  protected async copyCommand(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.command());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Clipboard refused: the command is on screen to select.
    }
  }
}
