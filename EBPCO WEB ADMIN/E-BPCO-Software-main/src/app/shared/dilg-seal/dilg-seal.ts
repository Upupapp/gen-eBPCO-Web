import { Component, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';

import { LguSettings } from '../../core/lgu/lgu-settings';

/**
 * The LGU's seal (Settings → Seal), wherever the portal shows its mark:
 * sidebar, sign-in, welcome, documents. The image is the `blob:` URL the
 * LguSettings store fetched from the API. With no seal uploaded — or before
 * an LGU is set up — a plain generic emblem in the brand colour stands in;
 * it is drawn here and resembles no real LGU's seal.
 */
@Component({
  selector: 'app-dilg-seal',
  imports: [NgTemplateOutlet],
  templateUrl: './dilg-seal.html',
  styleUrl: './dilg-seal.scss',
})
export class DilgSeal {
  private readonly lgu = inject(LguSettings);

  readonly size = input<number>(96);
  // Opt-in medallion treatment (bevel, gold rim-light, grounding shadow,
  // subtle 3D tilt) for the one or two "hero" placements — the small inline
  // brand marks in the sidebar/topbar/forms stay flat by default.
  readonly dimensional = input<boolean>(false);

  protected readonly sealUrl = this.lgu.sealUrl;
  /** "Municipality of X seal"; "eBPCO emblem" before an LGU is set up. */
  protected readonly alt = computed(() => {
    const official = this.lgu.officialName();
    return official === '' ? `${this.lgu.systemName()} emblem` : `${official} seal`;
  });
}
