import { AfterViewInit, Directive, ElementRef, OnDestroy, inject } from '@angular/core';

let nextId = 0;
const ID_PREFIX = 'field-error-';

/**
 * Ties a field's error message to its control, for every `.field-error` in a
 * template that imports this (design review, 4 Nov 2026: the walk-in intake
 * showed its messages but never marked a field, so no border turned red and a
 * screen reader never heard the error with its field).
 *
 * While the message is on screen, each control in its `.field` (or radio
 * `fieldset`) gets `aria-invalid="true"` and the message's id in
 * `aria-describedby`; both go when the message does. A message outside any
 * field (a whole-step note) marks nothing.
 */
@Directive({ selector: '.field-error' })
export class FieldErrorLink implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private controls: HTMLElement[] = [];
  private id = '';
  private destroyed = false;

  ngAfterViewInit(): void {
    // A message rendered by an @if block is normally in the page by now; if not, link once it is.
    if (this.host.isConnected) this.link();
    else queueMicrotask(() => this.link());
  }

  private link(): void {
    if (this.destroyed) return;
    const field = this.host.closest('.field, fieldset');
    if (!field) return;
    this.id = this.host.id || `${ID_PREFIX}${++nextId}`;
    this.host.id = this.id;
    this.controls = [...field.querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea')];
    for (const control of this.controls) {
      control.setAttribute('aria-invalid', 'true');
      const ids = describedBy(control);
      if (!ids.includes(this.id)) control.setAttribute('aria-describedby', [...ids, this.id].join(' '));
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    for (const control of this.controls) {
      const ids = describedBy(control).filter((id) => id !== this.id);
      if (ids.length > 0) control.setAttribute('aria-describedby', ids.join(' '));
      else control.removeAttribute('aria-describedby');
      // Another message still on the same control keeps it invalid.
      if (!ids.some((id) => id.startsWith(ID_PREFIX))) control.removeAttribute('aria-invalid');
    }
    this.controls = [];
  }
}

function describedBy(control: HTMLElement): string[] {
  return (control.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');
}
