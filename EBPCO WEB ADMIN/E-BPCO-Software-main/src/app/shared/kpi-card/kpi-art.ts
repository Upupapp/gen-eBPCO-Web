import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** The four shades of one card's colour that the tonal illustrations are drawn with. */
export interface KpiPalette {
  /** Darkest shade: what the whole drawing is recoloured to. */
  readonly ink: string;
  readonly mid: string;
  readonly line: string;
  /** Lightest shade: the card's own tint. */
  readonly soft: string;
}

/** One flat drawing per kind of figure. Several illustration concepts share a drawing. */
export type KpiDrawing =
  | 'totals'
  | 'users'
  | 'approved'
  | 'pending'
  | 'roles'
  | 'business'
  | 'eval'
  | 'payments'
  | 'permit'
  | 'logs'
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

let uid = 0;

/**
 * The "tonal" illustration in the corner of a KPI card (owner, 4 Dec 2026).
 *
 * Each drawing is a flat, full-colour picture, then recoloured by one SVG
 * filter into a single shade of the card's colour: dark parts become the
 * card's ink, white parts drop out to transparent. The picture reads as part
 * of the card's background rather than a sticker on top of it, which is the
 * whole point of the design, and one set of drawings serves every tone.
 *
 * The filter is a colour matrix rather than CSS `filter`/blend modes because
 * it is exact in every browser that renders SVG, and it keeps the drawing's
 * own shading (alpha follows lightness) instead of flattening it to a
 * silhouette.
 */
@Component({
  selector: 'app-kpi-art',
  templateUrl: './kpi-art.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
})
export class KpiArt {
  readonly drawing = input.required<KpiDrawing>();
  readonly palette = input.required<KpiPalette>();

  protected readonly filterId = `kpi-tone-${uid++}`;

  /**
   * Every pixel becomes the ink colour; its opacity is how dark it was
   * (1 − mean of r, g, b), times its own opacity. White → transparent.
   */
  protected readonly toneMatrix = computed(() => {
    const [r, g, b] = rgb01(this.palette().ink);
    const t = (v: number) => v.toFixed(3);
    return `0 0 0 0 ${t(r)}  0 0 0 0 ${t(g)}  0 0 0 0 ${t(b)}  -0.333 -0.333 -0.333 1 0`;
  });
}

/** `#rrggbb` → [r, g, b] in 0–1. Anything else falls back to the portal's navy. */
export function rgb01(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const h = m ? m[1] : '0f2747';
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Mixes `hex` toward `toward` by `amount` (0 = unchanged, 1 = `toward`). */
export function mix(hex: string, toward: string, amount: number): string {
  const a = rgb01(hex);
  const b = rgb01(toward);
  return (
    '#' +
    a
      .map((v, i) => Math.round((v + (b[i] - v) * amount) * 255))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}
