import { Directive, ElementRef, HostListener, inject } from '@angular/core';


import { tidyNamePart } from '../../core/format/person-name';

/**
 * What the server will save for a name typed here (standards round, 6 Dec
 * 2026; owner decision ED-03): trimmed, spaces collapsed, and a name typed
 * all lower case or ALL CAPS in Title Case ("juan dela cruz" -> "Juan Dela
 * Cruz", "DELA CRUZ" -> "Dela Cruz", "ñoño" -> "Ñoño"). Mixed case is kept
 * exactly as typed: "de la Cruz" and "McDonald" stay, which the old rule
 * (upper every first letter) broke. The server's normaliser has the last
 * word; this only shows the officer the same result on blur.
 */
export function capitalizeName(value: string): string {
  return tidyNamePart(value);
}

/**
 * Applies `capitalizeName` to a text input when the officer leaves it (on
 * blur, not keystroke-by-keystroke) — see call sites for which fields these
 * are. Blur, specifically, because rewriting `input.value` while someone is
 * still typing fights the browser's own cursor position; there is nothing
 * to fight once the field is no longer focused.
 *
 * Applied only to genuine person-name fields (an applicant's name, a
 * claimant's name, a new user's full name) — never a business name, a role
 * name, or a login username, which may be legitimately stylized or
 * case-sensitive.
 */
@Directive({
  selector: 'input[appCapitalizeName]',
  standalone: true,
})
export class CapitalizeNameDirective {
  private readonly el = inject(ElementRef<HTMLInputElement>);

  @HostListener('blur')
  onBlur(): void {
    const input = this.el.nativeElement;
    const capitalized = capitalizeName(input.value);
    if (capitalized === input.value) return;
    input.value = capitalized;
    // Not `input.dispatchEvent(new Event('change'))`: ngModel listens for
    // 'input', and dispatching that is what makes the bound property (and
    // therefore anything else reading it, like a submit handler) see the
    // corrected value rather than just the DOM display.
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
