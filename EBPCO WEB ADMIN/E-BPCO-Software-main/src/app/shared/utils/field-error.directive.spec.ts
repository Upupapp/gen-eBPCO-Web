import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { FieldErrorLink } from './field-error.directive';

@Component({
  imports: [FieldErrorLink],
  template: `
    <label class="field">
      <span class="field-label">Specify the use</span>
      <input id="use" type="text" aria-describedby="use-hint" />
      <span class="field-hint" id="use-hint">3 to 120 characters.</span>
      @if (showError()) {
        <span class="field-error">Specify the use of the building.</span>
      }
    </label>
    @if (showError()) {
      <span class="field-error" id="step-note">Fix the fields above.</span>
    }
  `,
})
class Host {
  readonly showError = signal(false);
}

describe('FieldErrorLink — a field\'s error marks its control (design review, 4 Nov 2026)', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#use')!;
    return { fixture, input };
  }

  it('sets aria-invalid and points aria-describedby at the message while it shows, then clears both', async () => {
    const { fixture, input } = await render();
    expect(input.hasAttribute('aria-invalid')).toBe(false);

    fixture.componentInstance.showError.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const error = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.field .field-error')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(`use-hint ${error.id}`);

    fixture.componentInstance.showError.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.getAttribute('aria-describedby')).toBe('use-hint');
  });

  it('marks nothing for a message outside any field', async () => {
    const { fixture } = await render();
    fixture.componentInstance.showError.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const note = (fixture.nativeElement as HTMLElement).querySelector('#step-note')!;
    expect(note.id).toBe('step-note');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[aria-invalid="true"]').length).toBe(1);
  });
});
