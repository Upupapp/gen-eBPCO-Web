import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';

import { LguSettings } from '../../core/lgu/lgu-settings';
import { DilgSeal } from '../dilg-seal/dilg-seal';

/** sessionStorage key: the intro has played in this browser session. */
export const AUTH_INTRO_SEEN_KEY = 'ebpco-admin-intro-seen';
/** The intro's full length; matches the last animation's end in auth-layout.scss. */
export const AUTH_INTRO_MS = 4700;

/**
 * The frame every sign-in screen sits in: the LGU's panel on the left (its
 * photo, tinted in its colours, its seal and the system's name — all from
 * Settings) and the light panel with the card on the right; the LGU's
 * official name is in the footer. Below 900px the panel is a band across
 * the top.
 *
 * With `intro`, the first visit in a browser session opens on the welcome
 * intro: the panel fills the screen, the seal and names rise, then it
 * narrows to its place and the card slides in. Never under reduced motion;
 * Skip, Escape, or moving focus into the form ends it at once.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [DilgSeal],
  templateUrl: './auth-layout.html',
  styleUrl: './auth-layout.scss',
  host: {
    '[class.intro]': 'playing()',
    '(document:keydown.escape)': 'endIntro()',
  },
})
export class AuthLayout implements OnInit {
  private readonly lgu = inject(LguSettings);
  private readonly document = inject(DOCUMENT);

  /** Play the welcome intro on the first visit of the session (the sign-in page only). */
  readonly intro = input(false);

  protected readonly playing = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly systemName = this.lgu.systemName;
  protected readonly tagline = this.lgu.tagline;
  /** "Municipality of San Jose, Province"; empty before an LGU is set up. */
  protected readonly lguLine = computed(() => {
    const official = this.lgu.officialName();
    if (official === '') return '';
    const province = this.lgu.printedProvince();
    return province ? `${official}, ${province}` : official;
  });
  protected readonly panelLabel = computed(() =>
    [this.systemName(), this.lguLine()].filter((part) => part !== '').join(', '),
  );
  protected readonly footer = computed(
    () => `© ${new Date().getFullYear()} ${this.lguLine() || this.systemName()}. All rights reserved.`,
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  ngOnInit(): void {
    if (this.intro() && !this.seen() && !this.reducedMotion()) {
      this.playing.set(true);
      this.timer = setTimeout(() => this.endIntro(), AUTH_INTRO_MS);
    }
  }

  protected endIntro(): void {
    if (!this.playing()) return;
    clearTimeout(this.timer);
    this.playing.set(false);
    try {
      this.document.defaultView?.sessionStorage.setItem(AUTH_INTRO_SEEN_KEY, '1');
    } catch {
      // Storage refused (private mode, blocked site data): the intro may play again next visit.
    }
  }

  private seen(): boolean {
    try {
      return this.document.defaultView?.sessionStorage.getItem(AUTH_INTRO_SEEN_KEY) === '1';
    } catch {
      return true; // can't remember it, so don't replay it on every visit
    }
  }

  private reducedMotion(): boolean {
    return this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
  }
}
