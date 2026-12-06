import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { AccessLevel, AccessRequestApi } from '../../core/api/access-request.api';
import { USER_PORTAL_BASE_URL } from '../../core/config/user-portal.config';
import { ALL_PERMIT_TYPES, PermitType } from '../../core/domain/permit.model';
import { AuthLayout } from '../../shared/auth-layout/auth-layout';
import { DilgSeal } from '../../shared/dilg-seal/dilg-seal';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { CapitalizeNameDirective } from '../../shared/utils/capitalize-name.directive';
import { MOBILE_FORMAT_EXAMPLE, validateEmail, validateMobileNumber } from '../../shared/utils/validators';
/** The server requires 20 characters. Matched exactly, so neither side surprises. */
const MIN_JUSTIFICATION = 20;

/** Every required field's `name` attribute, mapped to the label a person reads on screen — so a blank-form submit can say which ones, not just that some exist. */
const REQUIRED_FIELD_LABELS: Record<string, string> = {
  fullName: 'Full name',
  email: 'Work email address',
  mobileNumber: 'Mobile number',
  position: 'Office and position',
  justification: 'Why you need access',
};

/**
 * Requesting an account. It does not create one.
 *
 * Owner ruling, 2026-08-31: sign-up on the admin portal is not allowed, least
 * of all as super admin. Every request is subject to a super admin's approval,
 * who assigns which forms may be worked on and at what level.
 *
 * ── What this page used to do ───────────────────────────────────────────
 *
 * It collected a password, validated it, and ran `navigateByUrl('/login')`.
 * Nothing was sent, no account was made, the password was discarded, and the
 * redirect read as success (F-24). This page still creates nothing — but now
 * it says so while actually forwarding the request to someone who can.
 *
 * ── No password here, on purpose ────────────────────────────────────────
 *
 * A credential chosen before an account exists is a credential stored
 * somewhere, for an account that may never be approved. The password is set
 * when the account is created, by the person it belongs to.
 *
 * ── Least access is the default ─────────────────────────────────────────
 *
 * `requestedLevel` starts at 'view' and no form is pre-ticked. A request
 * defaulting to full access across every permit type is one an approver waves
 * through, and the assignment that results is nobody's decision.
 */
@Component({
  selector: 'app-register',
  imports: [FormsModule, RouterLink, AuthLayout, DilgSeal, CapitalizeNameDirective],
  templateUrl: './register.html',
  styleUrl: './register.scss',
})
export class Register {
  private readonly requests = inject(AccessRequestApi);
  private readonly lgu = inject(LguSettings);
  /** "the Municipality of X"; "the LGU" before one is set up. */
  protected readonly issuer = computed(() => {
    const official = this.lgu.officialName();
    return official === '' ? 'the LGU' : `the ${official}`;
  });
  protected readonly userPortal = inject(USER_PORTAL_BASE_URL);
  protected readonly permitTypes = ALL_PERMIT_TYPES;

  protected fullName = '';
  protected email = '';
  protected mobileNumber = '';
  protected position = '';
  protected justification = '';
  protected requestedLevel: AccessLevel = 'view';

  private readonly selected = signal<ReadonlySet<PermitType>>(new Set());
  protected readonly selectedCount = computed(() => this.selected().size);

  protected readonly submitting = signal(false);
  /** null until submitted; then the honest outcome, which is never "approved". */
  protected readonly outcome = signal<'received' | 'unavailable' | null>(null);
  protected readonly formError = signal('');
  protected readonly emailInvalid = signal(false);
  protected readonly mobileInvalid = signal(false);
  /** "0917 123 4567": the shape every screen shows a mobile in. */
  protected readonly mobileExample = MOBILE_FORMAT_EXAMPLE;

  protected isSelected(type: PermitType): boolean {
    return this.selected().has(type);
  }

  protected toggle(type: PermitType): void {
    const next = new Set(this.selected());
    if (!next.delete(type)) next.add(type);
    this.selected.set(next);
    this.formError.set('');
  }

  protected onFieldChange(): void {
    this.formError.set('');
    this.emailInvalid.set(false);
    this.mobileInvalid.set(false);
  }

  async onSubmit(form: NgForm): Promise<void> {
    if (this.submitting()) return;
    this.onFieldChange();

    if (form.invalid) {
      // Named, not generic — a single "fill in every field" on a form this
      // long left the requester to scan every field themselves to find
      // which one(s) were actually still empty.
      const missing = Object.entries(REQUIRED_FIELD_LABELS)
        .filter(([name]) => form.controls?.[name]?.invalid)
        .map(([, label]) => label);
      this.formError.set(
        missing.length > 0
          ? `Fill in: ${missing.join(', ')}.`
          : 'Please fill in every field.',
      );
      return;
    }
    // The portal's one email pattern (shared/utils/validators.ts), lower-cased (ED-11).
    const email = validateEmail(this.email);
    if (!email.valid) {
      this.emailInvalid.set(true);
      this.formError.set('Please enter a valid email address.');
      return;
    }
    // Any Philippine shape (0917…, +63 917…, 63 917…, spaces or dashes), sent
    // as 09XXXXXXXXX: the one stored shape, which every server accepts (API 8).
    const mobile = validateMobileNumber(this.mobileNumber);
    if (!mobile.valid) {
      this.mobileInvalid.set(true);
      this.formError.set(mobile.error ?? `Enter a mobile number like ${MOBILE_FORMAT_EXAMPLE}.`);
      return;
    }
    if (this.selected().size === 0) {
      this.formError.set('Choose at least one form you need access to.');
      return;
    }
    // The server's own floor, with the server's own reason: an approver given
    // "pls" has been given nothing to weigh. Enforced here so it is caught in
    // the field rather than as a 400 after submitting.
    if (this.justification.trim().length < MIN_JUSTIFICATION) {
      this.formError.set(
        `Say a little more about why you need access — at least ${MIN_JUSTIFICATION} characters. `
          + 'An administrator has to decide from this.',
      );
      return;
    }

    this.submitting.set(true);
    try {
      const result = await this.requests.submit({
        fullName: this.fullName,
        email: email.normalized,
        mobileNumber: mobile.normalized,
        position: this.position,
        requestedPermitTypes: [...this.selected()],
        requestedLevel: this.requestedLevel,
        justification: this.justification,
      });

      if (result.kind === 'rejected') {
        this.formError.set(result.message);
        return;
      }
      this.outcome.set(result.kind);
    } finally {
      this.submitting.set(false);
    }
  }
}
