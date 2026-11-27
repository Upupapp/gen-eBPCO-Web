import { Component, ElementRef, OnDestroy, OnInit, afterNextRender, computed, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { Icon } from '../../shared/icon/icon';
import { lguSettingsNow } from '../../core/lgu/lgu-state';
import {
  CHECKLIST_STAGES, CHECKLIST_STAGE_LABELS, ChecklistStage, MAX_HARD_COPIES, MAX_HARD_COPY_NOTE,
} from '../../core/domain/requirements-catalog';

/** The document dialog's fields; `hardCopies` is what the number box holds (null when it is cleared). */
export interface DocumentDraft {
  label: string;
  required: boolean;
  description: string;
  stage: ChecklistStage;
  hardCopies: number | null;
  hardCopyNote: string;
}

export function emptyDocumentDraft(): DocumentDraft {
  return { label: '', required: true, description: '', stage: 'Initial', hardCopies: 0, hardCopyNote: '' };
}

/** What is wrong with a draft, per field, in the server's terms; an empty object when it can be saved. */
export interface DocumentDraftProblems {
  label?: string;
  hardCopies?: string;
  hardCopyNote?: string;
}

/**
 * Checks a draft against the server's limits (migration 071: 0-20 copies, a
 * note of at most 200 characters) and against the other documents on the same
 * checklist: two rows with the same name read to an officer as one requirement
 * listed twice, even though their codes differ.
 */
export function documentDraftProblems(draft: DocumentDraft, otherLabels: readonly string[]): DocumentDraftProblems {
  const problems: DocumentDraftProblems = {};
  const label = draft.label.trim();
  if (!label) {
    problems.label = 'Enter the document name.';
  } else if (otherLabels.some((other) => other.trim().toLowerCase() === label.toLowerCase())) {
    problems.label = `"${label}" is already on this checklist.`;
  }
  // A cleared number box gives null; a string can only come from a test or an older caller.
  const blank = draft.hardCopies === null || draft.hardCopies === undefined || String(draft.hardCopies).trim() === '';
  const copies = Number(draft.hardCopies);
  if (blank || !Number.isInteger(copies) || copies < 0 || copies > MAX_HARD_COPIES) {
    problems.hardCopies = `Enter a whole number from 0 to ${MAX_HARD_COPIES}.`;
  }
  if (draft.hardCopyNote.trim().length > MAX_HARD_COPY_NOTE) {
    problems.hardCopyNote = `Keep the note to ${MAX_HARD_COPY_NOTE} characters or fewer.`;
  }
  return problems;
}

export function hasDocumentDraftProblems(problems: DocumentDraftProblems): boolean {
  return Boolean(problems.label || problems.hardCopies || problems.hardCopyNote);
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Add or edit one document on a permit type's checklist (Permit Release >
 * Permit types). The house dialog: a header with the title and the checklist
 * it belongs to, labelled fields, Cancel and Save in the footer. Saving only
 * hands the draft back; the page puts it on its local list and "Save
 * Checklist" publishes the whole list, as before.
 */
@Component({
  selector: 'app-requirement-document-dialog',
  imports: [FormsModule, Icon],
  templateUrl: './requirement-document-dialog.html',
  styleUrl: './requirement-document-dialog.scss',
})
export class RequirementDocumentDialog implements OnInit, OnDestroy {
  readonly mode = input.required<'add' | 'edit'>();
  readonly initial = input.required<DocumentDraft>();
  /** "Building Permit · New applications", under the title. */
  readonly subtitle = input('');
  /** The other documents' names on this checklist, for the duplicate check. */
  readonly otherLabels = input<readonly string[]>([]);
  /** The code a new document would get, from its name (add only). */
  readonly codeFor = input<((label: string) => string) | null>(null);

  readonly saved = output<DocumentDraft>();
  readonly cancelled = output<void>();

  protected readonly stages = CHECKLIST_STAGES;
  protected readonly stageLabels = CHECKLIST_STAGE_LABELS;
  protected readonly maxHardCopies = MAX_HARD_COPIES;
  protected readonly maxHardCopyNote = MAX_HARD_COPY_NOTE;
  /** "e.g. Submit it at the <the LGU's fire station>." */
  protected readonly hardCopyPlaceholder = computed(() => `e.g. Submit it at the ${lguSettingsNow().offices.fire.name}.`);

  protected draft: DocumentDraft = emptyDocumentDraft();
  protected readonly submitted = signal(false);

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  /** The button that opened the dialog: focus goes back to it on close. */
  private readonly opener: HTMLElement | null =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null;

  constructor() {
    afterNextRender(() => this.box().nativeElement.querySelector<HTMLElement>('#doc-dialog-name')?.focus());
  }

  ngOnInit(): void {
    this.draft = { ...this.initial() };
  }

  ngOnDestroy(): void {
    if (this.opener?.isConnected) this.opener.focus();
  }

  protected problems(): DocumentDraftProblems {
    return this.submitted() ? documentDraftProblems(this.draft, this.otherLabels()) : {};
  }

  protected codePreview(): string {
    const derive = this.codeFor();
    return derive && this.draft.label.trim() ? derive(this.draft.label) : '';
  }

  protected save(): void {
    this.submitted.set(true);
    const problems = documentDraftProblems(this.draft, this.otherLabels());
    if (hasDocumentDraftProblems(problems)) {
      const first = problems.label ? 'doc-dialog-name' : problems.hardCopies ? 'doc-dialog-copies' : 'doc-dialog-note';
      this.box().nativeElement.querySelector<HTMLElement>(`#${first}`)?.focus();
      return;
    }
    this.saved.emit({ ...this.draft, hardCopies: Number(this.draft.hardCopies) });
  }

  protected cancel(): void {
    this.cancelled.emit();
  }

  /** Keeps Tab and Shift+Tab inside the dialog while it is open. */
  protected trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const box = this.box().nativeElement;
    const focusables = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !box.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
