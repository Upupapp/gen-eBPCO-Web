import { Component, computed, inject, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Icon } from '../icon/icon';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { KpiArt, KpiDrawing, KpiPalette, mix } from './kpi-art';

export type KpiTone = 'brand' | 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'violet';
export type KpiDensity = 'standard' | 'compact';
export type KpiSize = 'standard' | 'large';
/**
 * Where the trend renders. Kept for the call sites that set it: the tonal card
 * has one line under the value, and a trend always goes there whichever is set.
 */
export type KpiTrendPlacement = 'main' | 'footer';

// A closed library of illustration concepts, grouped by meaning rather than
// one bespoke asset per card — e.g. every pending-state metric across
// Applications/Payments/Permit Release/System Logs reuses 'pending', tinted
// by that card's own `tone`. Several concepts share one drawing (see
// DRAWING below); the later, more specific ones (rejected, disabled, …) were
// added with the tonal cards so a card can say what it counts.
export type KpiIllustration =
  | 'totals'
  | 'users'
  | 'active'
  | 'pending'
  | 'roles'
  | 'applications'
  | 'businesses'
  | 'evaluations'
  | 'payments'
  | 'permit'
  | 'logs'
  | 'success'
  | 'critical'
  | 'warning'
  | 'rejected'
  | 'disabled'
  | 'verified'
  | 'new'
  | 'prep'
  | 'delivery'
  | 'time'
  | 'sessions';

const DRAWING: Record<KpiIllustration, KpiDrawing> = {
  totals: 'totals',
  applications: 'totals',
  users: 'users',
  active: 'approved',
  success: 'approved',
  pending: 'pending',
  roles: 'roles',
  businesses: 'business',
  evaluations: 'eval',
  payments: 'payments',
  permit: 'permit',
  logs: 'logs',
  critical: 'critical',
  warning: 'warning',
  rejected: 'rejected',
  disabled: 'disabled',
  verified: 'verified',
  new: 'new',
  prep: 'prep',
  delivery: 'delivery',
  time: 'time',
  sessions: 'sessions',
};

export interface KpiTrend {
  label: string;
  direction: 'up' | 'down';
  /** Meaning is independent of direction — a rising "Overdue" count is negative, a rising "Approved" count is positive. */
  sentiment: 'positive' | 'negative';
  /** The comparison period shown next to the change, e.g. "vs last month". Only set this when a real prior-period comparison backs it. */
  comparison?: string;
}

let uid = 0;

// Colours are a closed `tone` enum — pages never pass a raw hex value in.
// `brand` is the LGU's own primary (LguSettings), so its shades are mixed
// here rather than listed.
const PALETTE: Record<Exclude<KpiTone, 'brand'>, KpiPalette> = {
  neutral: { ink: '#4b5563', mid: '#6b7080', line: '#c4c8d0', soft: '#e5e7eb' },
  info: { ink: '#1d4ed8', mid: '#2563eb', line: '#93c5fd', soft: '#dbeafe' },
  success: { ink: '#15803d', mid: '#16a34a', line: '#86d9a3', soft: '#d3f5df' },
  warning: { ink: '#b45309', mid: '#d97706', line: '#f5c266', soft: '#fde9b8' },
  danger: { ink: '#b91c1c', mid: '#dc2626', line: '#fca5a5', soft: '#fee2e2' },
  violet: { ink: '#6d28d9', mid: '#7c3aed', line: '#c4b5fd', soft: '#ede9fe' },
};

/**
 * The one canonical KPI/stat/metric surface for the whole app.
 *
 * ── The tonal card (owner, 4 Dec 2026) ────────────────────────────────────
 *
 * A calm white card that fades into a faint tint of its colour: a coloured dot
 * and the label, the figure, and at most one short line under it — the change
 * against the last period, or a short computed footnote such as "68% of all
 * applications". The illustration sits low in the corner, recoloured into one
 * shade of the card's colour so it reads as background (see KpiArt).
 *
 * There is deliberately no footer any more: the progress bars, sparklines and
 * explanatory notes under the figure were removed at the owner's request
 * ("remove also the bottom texts"). A `description` is still read out to
 * assistive technology; it is just not printed.
 */
@Component({
  selector: 'app-kpi-card',
  imports: [Icon, NgTemplateOutlet, KpiArt],
  templateUrl: './kpi-card.html',
  styleUrl: './kpi-card.scss',
})
export class KpiCard {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  /** A unit/suffix rendered smaller and muted next to the value (e.g. "days", "GB"). Omit for currency, where the symbol is conventionally part of the value itself. */
  readonly unit = input<string>('');
  /** What this metric IS. Not printed on the card; read out to assistive technology. */
  readonly description = input<string>('');
  /**
   * A short computed footnote about the current number — e.g. "68% of all
   * applications". Never invented; omit rather than fabricate. Only a footnote
   * that carries a figure is printed; a plain explanatory note ("All activity
   * logged today") is read out to assistive technology but not printed, since
   * the owner asked for the notes under the figures to go.
   */
  readonly support = input<string>('');
  readonly icon = input<string>('');
  readonly tone = input<KpiTone>('neutral');
  /** Selects an illustration from the shared library. Omit to render none. */
  readonly illustration = input<KpiIllustration | ''>('');
  readonly trend = input<KpiTrend | null>(null);
  readonly trendPlacement = input<KpiTrendPlacement>('main');
  readonly density = input<KpiDensity>('standard');
  /** A bigger card for a page where these cards are the primary navigation surface rather than a dense KPI row. */
  readonly size = input<KpiSize>('standard');
  /** Only set this when the card genuinely navigates or performs an action — it renders a real button with a nav arrow, hover, and focus affordances. Static cards stay visually inert and show no arrow. */
  readonly interactive = input(false);
  /** Overrides the button's computed accessible name; only relevant when `interactive` is true. */
  readonly ariaLabel = input<string>('');

  readonly activated = output<void>();

  protected readonly labelId = `kpi-label-${uid++}`;

  protected readonly hostClass = computed(
    () =>
      `kpi-card tone-${this.tone()} density-${this.density()} size-${this.size()}${this.interactive() ? ' is-interactive' : ''}`,
  );

  private readonly lgu = inject(LguSettings);

  protected readonly palette = computed<KpiPalette>(() => {
    const tone = this.tone();
    if (tone !== 'brand') return PALETTE[tone];
    const primary = this.lgu.colours().primary;
    return {
      ink: mix(primary, '#000000', 0.15),
      mid: primary,
      line: mix(primary, '#ffffff', 0.55),
      soft: mix(primary, '#ffffff', 0.85),
    };
  });

  /** The card's tint and dot colour, as CSS custom properties for kpi-card.scss. */
  protected readonly toneStyle = computed(() => ({
    '--kpi-soft': this.palette().soft,
    '--kpi-mid': this.palette().mid,
  }));

  /** `support`, if it is a computed figure worth printing (see `support`). */
  protected readonly printedSupport = computed(() => (/\d/.test(this.support()) ? this.support() : ''));

  /**
   * What a non-interactive card says only to assistive technology: its
   * description, and a plain note when that note is the card's one line
   * (with a trend, the trend is the line and the note is dropped, as on screen).
   */
  protected readonly spokenNote = computed(() => {
    const note = this.trend() || this.printedSupport() ? '' : this.support();
    return [this.description(), note].filter(Boolean).join('. ');
  });

  protected readonly drawing = computed<KpiDrawing | null>(() => {
    const concept = this.illustration();
    return concept ? DRAWING[concept] : null;
  });

  protected readonly accessibleLabel = computed(() => {
    const override = this.ariaLabel();
    if (override) return override;
    const value = this.unit() ? `${this.value()} ${this.unit()}` : this.value();
    const parts = [this.label(), value];
    if (this.description()) parts.push(this.description());
    const t = this.trend();
    if (t) parts.push(t.comparison ? `${t.label} ${t.comparison}` : t.label);
    else if (this.support()) parts.push(this.support());
    return parts.join(', ');
  });

  protected onActivate(): void {
    this.activated.emit();
  }
}
