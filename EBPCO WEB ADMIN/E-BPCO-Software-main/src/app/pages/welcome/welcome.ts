import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DilgSeal } from '../../shared/dilg-seal/dilg-seal';
import { Icon } from '../../shared/icon/icon';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { manilaYear } from '../../core/format/date';

// An informational page about E-BPCO Administration, reachable at /welcome;
// the sign-in link itself opens on /login and its welcome intro. Tells an
// authorized staff member what this is. Purely presentational: no session/auth state,
// no form, nothing SessionService or authGuard need know about.
@Component({
  selector: 'app-welcome',
  imports: [RouterLink, DilgSeal, Icon],
  templateUrl: './welcome.html',
  styleUrl: './welcome.scss',
})
export class Welcome {
  private readonly lgu = inject(LguSettings);

  // The year in Manila (the footer's copyright), not the browser's zone.
  protected readonly currentYear = manilaYear();
  protected readonly systemName = this.lgu.systemName;
  protected readonly officialName = this.lgu.officialName;
  protected readonly tagline = this.lgu.tagline;
  /** The province line; none for Metro Manila or before an LGU is set up. */
  protected readonly province = this.lgu.printedProvince;
  /** "municipal" / "city" personnel; "LGU" before an LGU is set up. */
  protected readonly personnel = computed(() => {
    const kind = this.lgu.kindWord();
    return kind === 'City' ? 'city' : kind === 'Municipality' ? 'municipal' : 'LGU';
  });
  /** "Municipality of X, Province" — whose portal this is, for the footer. */
  protected readonly owner = computed(() => {
    const official = this.officialName();
    if (official === '') return this.systemName();
    const province = this.province();
    return province === null ? official : `${official}, ${province}`;
  });
}
