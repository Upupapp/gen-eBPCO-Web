import { ListDatePipe } from '../../shared/utils/list-date.pipe';
import { TeamsApi } from '../../core/api/teams.api';
import { Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Topbar } from '../../shared/topbar/topbar';
import { QueueLoadNotice } from '../../shared/queue-load-notice/queue-load-notice';
import { Icon } from '../../shared/icon/icon';
import { Avatar } from '../../shared/avatar/avatar';
import { KpiCard, KpiIllustration, KpiTone } from '../../shared/kpi-card/kpi-card';
import { Pagination } from '../../shared/pagination/pagination';
import { FilterPanel } from '../../shared/filter-panel/filter-panel';
import { ConfirmDialog } from '../../shared/confirm-dialog/confirm-dialog';
import { downloadCsv } from '../../shared/utils/export-csv';
import { buildBusinessDetail, buildRealBusinessDetail } from './business-detail-data';
import { ApplicationStore } from '../../core/domain/application-store';
import { Business } from '../../core/domain/business.model';
import { ToastService } from '../../shared/toast/toast.service';
import { validateEmail, validateMobileNumber } from '../../shared/utils/validators';
import { CapitalizeNameDirective } from '../../shared/utils/capitalize-name.directive';
import { LguSettings } from '../../core/lgu/lgu-settings';
import { REAL_CATEGORY_OPTIONS } from '../../core/domain/business-categories';
import {
  BusinessSaveWarning, StaffBusinessesApi, StaffBusinessDetail, StaffBusinessImported, StaffBusinessRow,
} from '../../core/api/staff-businesses.api';
import { TakenBusiness } from '../../core/api/problem';
import { ImportedBadge } from '../../shared/records/imported-badge';
import { HolderLinkPanel } from '../../shared/records/holder-link-panel';
import { RecordImportDialog } from '../../shared/records/record-import-dialog';
import { ApplicantPhotoService } from '../../shared/avatar/applicant-photo.service';
import { SessionService } from '../../core/session/session.service';
import { ACTION_PERMISSIONS } from '../../core/session/permissions';
import { onTick } from '../../core/session/live-refresh';
import { formatDateTime, manilaDay, manilaDayOf, manilaToday, timeAgo } from '../../core/format/date';
import { formatCount } from '../../core/format/money';
import { formatMobile } from '../../core/format/phone';
import { plural } from '../../core/format/plural';
import { EMPTY } from '../../core/format/empty';
import { NAME_SUFFIXES, personName, personSortName } from '../../core/format/person-name';
import { barangayLabel } from '../../core/format/address';
import { statusLabel, statusTone } from '../../core/status/status-map';

type SubTab = 'analytics' | 'recent-activity';
type ViewMode = 'list' | 'create' | 'detail';
type DetailTab = 'overview' | 'applications' | 'documents' | 'users' | 'activity';

interface RingStat {
  label: string;
  value: string;
  icon: string;
  tone: KpiTone;
  illustration: KpiIllustration;
  pct: number;
  isTotal: boolean;
  support: string;
}

/** Trimmed, inner spaces collapsed: what the server saves for a business name or street (ED-08), casing as typed. */
function collapseSpaces(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

interface BusinessRow {
  id: string;
  code: string;
  /** The server's category text (one of REAL_CATEGORY_OPTIONS for every business it holds). */
  category: string;
  /** The DTI/SEC/CDA number as stored; the CSV used to write the internal id under "Registration No.". */
  registrationNumber: string;
  /** The barangay as lists show it, "Brgy. Poblacion" (EV-19). */
  city: string;
  /** House number / street; null when the record has none (shown "—"). */
  street: string | null;
  /** The owner's display name, "Juan S. Dela Cruz Jr.". */
  contactName: string;
  /** The owner's sorted name, "Dela Cruz, Juan S. Jr.": what the CSV export writes (API 5). */
  contactSortName: string;
  /** "0917 123 4567", "—" when there is none, or the no-account note for a register's owner. */
  contactPhone: string;
  /** Null for the local-demo path, which has no account id or stored photo to fetch. */
  contactAccountId: string | null;
  contactHasPhoto: boolean;
  dateCreated: string;
  /** `null` when unknown. It was `8 + (hash(id) % 16)`, which sat beside a real "Active Users" count and contradicted it. */
  userCount: number | null;
  status: 'Active' | 'Inactive';
  /** Imported from the registry kept before eBPCO (migration 069); null or absent for one registered in eBPCO. */
  imported?: StaffBusinessImported | null;
  /** The owner is the person the registry names, with no account yet: no email, mobile or Citizens page to show. */
  ownerIsHolder?: boolean;
}

/** What a business from the registry shows where an owner's contact would be. */
const NO_ACCOUNT_YET = 'No account yet (from the register)';

interface ActivityItem {
  name: string;
  text: string;
  dateLabel: string;
  agoLabel: string;
  color: string;
}

/** A note left on screen after a save: a server warning (API 10) or a name to check (ED-02). */
interface SaveNotice {
  text: string;
  /** The other business the note is about, to open it; null when there is none. */
  businessId: string | null;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

interface GrowthPoint {
  label: string;
  year: number;
  value: number;
}

@Component({
  selector: 'app-businesses',
  imports: [Topbar,
    QueueLoadNotice, Icon, Avatar, KpiCard, Pagination, FormsModule, FilterPanel, ConfirmDialog,
    CapitalizeNameDirective, ImportedBadge, HolderLinkPanel, RecordImportDialog, ListDatePipe, RouterLink],
  templateUrl: './businesses.html',
  styleUrl: './businesses.scss',
})
export class Businesses {
  protected readonly store = inject(ApplicationStore);
  private readonly businessesApi = inject(StaffBusinessesApi);
  protected readonly photos = inject(ApplicantPhotoService);

  /**
   * `GET /staff/businesses` is real and this page now calls it (P-4b) — the
   * rows below come straight from the server on real data, not the always-
   * empty `store.businesses()`. `null` until the first fetch resolves.
   */
  private readonly realRows = signal<StaffBusinessRow[] | null>(null);
  /** A message when the real fetch could not be completed — `null` on success, and while still loading. */
  protected readonly realListError = signal<string | null>(null);
  private readonly toast = inject(ToastService);

  /**
   * `/businesses/:id` (withComponentInputBinding): opens that business's
   * detail, e.g. from a 409 that names the business already holding a
   * registration number (API 28). Absent on the plain list.
   */
  readonly id = input<string>();

  constructor(private readonly router: Router) {
    effect(() => {
      const isSeed = this.store.isSeedData();
      if (!isSeed) {
        untracked(() => {
          void this.loadRealBusinesses();
        });
      }
    });
    effect(() => {
      const id = this.id();
      if (!id || this.store.isSeedData()) return;
      untracked(() => void this.openBusinessById(id));
    });
  }

  /** Opens one business's detail by id: from the list when it is there, else from `GET /staff/businesses/:id`. */
  private async openBusinessById(businessId: string): Promise<boolean> {
    const listed = (this.realRows() ?? []).find((r) => r.id === businessId);
    if (listed) {
      this.openDetail(this.toRealBusinessRow(listed));
      return true;
    }
    const result = await this.businessesApi.detail(businessId);
    if (result.kind !== 'ok') return false;
    this.openDetail(this.toRealBusinessRow(result.detail));
    return true;
  }

  private async loadRealBusinesses(): Promise<void> {
    const result = await this.businessesApi.list();
    if (result.kind === 'ok') {
      this.realRows.set([...result.rows]);
      this.realListError.set(null);
    } else if (result.kind === 'unavailable') {
      this.realRows.set([]);
      this.realListError.set("This deployment's business directory endpoint isn't reachable.");
    } else {
      this.realRows.set([]);
      this.realListError.set(`Could not load the business directory: ${result.message}`);
    }
  }

  /**
   * Live updates (LiveRefresh): a business registered, edited, deactivated or
   * imported elsewhere shows without a reload, and so does an application
   * filed for the open one. Quiet: no loading state, the rows on screen stay
   * until the new ones arrive (and stay if the fetch fails), and the page,
   * filters and selection are left as they are. The open business's detail is
   * read again too, except while its edit form is open.
   */
  private readonly followPulse = onTick(
    () => this.refreshQuietly(),
    ['businesses', 'citizens', 'records', 'applications'],
  );

  private async refreshQuietly(): Promise<void> {
    if (this.store.isSeedData()) return;
    const result = await this.businessesApi.list();
    if (result.kind === 'ok') {
      this.realRows.set([...result.rows]);
      this.realListError.set(null);
      const shown = this.selectedBusiness();
      const fresh = shown === null ? undefined : result.rows.find((r) => r.id === shown.id);
      if (fresh) this.selectedBusiness.set(this.toRealBusinessRow(fresh));
    }
    const open = this.selectedBusiness();
    if (open === null || this.view() !== 'detail' || this.editingBusiness()) return;
    const detail = await this.businessesApi.detail(open.id);
    if (detail.kind === 'ok' && this.selectedBusiness()?.id === open.id && !this.editingBusiness()) {
      this.realDetail.set(detail.detail);
    }
  }

  protected readonly view = signal<ViewMode>('list');
  protected readonly activeSubTab = signal<SubTab>('analytics');

  // The shared formatters, for the template: status chips from the one status
  // map (business and application families), counts and plurals one way.
  protected readonly statusLabel = statusLabel;
  protected readonly statusTone = statusTone;
  protected readonly formatCount = formatCount;
  protected readonly plural = plural;
  /** The owner's suffix select: None, then these. */
  protected readonly nameSuffixes = NAME_SUFFIXES;

  /**
   * Notes from the last save, kept on screen until dismissed (a toast is gone
   * before it is read): the server's `warnings` (the same owner already has a
   * business with this name; API 10) and, when the server had to guess how
   * the owner's name splits, a request to check it (ED-02). Never blocking:
   * the save has already happened.
   */
  protected readonly saveNotices = signal<readonly SaveNotice[]>([]);

  private showSaveNotices(warnings: readonly BusinessSaveWarning[], ownerNameUnsure: boolean): void {
    const notices: SaveNotice[] = warnings.map((w) => ({ text: w.message, businessId: w.businessId ?? null }));
    if (ownerNameUnsure) {
      notices.push({
        text: 'Check the owner\'s name: the server was not sure which words are the first, middle and last name. '
          + 'Correct it on the owner\'s page under Citizens if it is wrong.',
        businessId: null,
      });
    }
    this.saveNotices.set(notices);
  }

  protected dismissSaveNotices(): void {
    this.saveNotices.set([]);
  }

  /** Opens the other business a warning names: from the list, else read from the server. */
  protected async openNoticeBusiness(businessId: string): Promise<void> {
    const row = this.businessRows().find((r) => r.id === businessId);
    if (row) {
      this.openDetail(row);
      return;
    }
    if (this.store.isSeedData() || !(await this.openBusinessById(businessId))) {
      this.toast.info('That business could not be opened here. Search for it by name.');
    }
  }

  /**
   * `GET /staff/businesses` (P-4b) is the real source for these four cards
   * now — `realRows()`, not the always-empty `ApplicationStore._businesses`
   * (the queue API sends `businessName`/`applicant` as plain strings, not a
   * joinable id, and `replaceApplications` wipes `_businesses`/`_applicants`
   * to `[]` on every real load, which is why this branch used to fall back
   * to a coarser "distinct names in the queue" count with Active/Inactive
   * reading '—'). `store.businesses()`/`applicants()` are still the source
   * on seed data.
   */
  protected readonly ringStats = computed<RingStat[]>(() => {
    if (!this.store.isSeedData()) {
      // Businesses imported from the registry kept before eBPCO (migration 069)
      // count as businesses (owner, 4 Nov 2026: imported records reflect in the
      // figures). The people an imported register names are not users until
      // they are linked to an account, so Total users still leaves them out.
      const rows = this.realRows() ?? [];
      const fromRegistry = rows.filter((r) => r.imported).length;
      const totalUsers = new Set(rows.filter((r) => !r.owner.isRecordHolder).map((r) => r.owner.applicantId)).size;
      const active = rows.filter((r) => r.status === 'Active').length;
      const inactive = rows.filter((r) => r.status === 'Inactive').length;
      const total = rows.length;
      const pctOfTotal = (n: number) => (total ? Math.round((n / total) * 100) : 0);
      return [
        {
          label: 'Total users',
          value: formatCount(totalUsers),
          icon: 'users',
          tone: 'info',
          illustration: 'users',
          pct: 100,
          isTotal: true,
          support: 'Distinct business owners in the real business directory',
        },
        {
          label: 'Active businesses',
          value: formatCount(active),
          icon: 'check-circle',
          tone: 'success',
          illustration: 'success',
          pct: pctOfTotal(active),
          isTotal: false,
          support: `${pctOfTotal(active)}% of total businesses`,
        },
        {
          label: 'Inactive businesses',
          value: formatCount(inactive),
          icon: 'building',
          tone: 'danger',
          illustration: 'rejected',
          pct: pctOfTotal(inactive),
          isTotal: false,
          support: `${pctOfTotal(inactive)}% of total businesses`,
        },
        {
          label: 'Total businesses',
          value: formatCount(total),
          icon: 'building',
          tone: 'violet',
          illustration: 'businesses',
          pct: 100,
          isTotal: false,
          support: fromRegistry > 0
            ? `${formatCount(fromRegistry)} of them from the registry before eBPCO`
            : 'Registered in the real business directory',
        },
      ];
    }
    const totalUsers = this.store.applicants().length || 1;
    const businesses = this.store.businesses();
    const active = businesses.filter((b) => b.status === 'Active').length;
    const inactive = businesses.filter((b) => b.status === 'Inactive').length;
    const total = businesses.length;
    return [
      {
        label: 'Total users',
        value: formatCount(totalUsers),
        icon: 'users',
        tone: 'info',
        illustration: 'users',
        pct: 100,
        isTotal: true,
        support: 'Across all registered businesses',
      },
      {
        label: 'Active businesses',
        value: formatCount(active),
        icon: 'check-circle',
        tone: 'success',
        illustration: 'success',
        pct: Math.round((active / totalUsers) * 100),
        isTotal: false,
        support: `${Math.round((active / totalUsers) * 100)}% of total users`,
      },
      {
        label: 'Inactive businesses',
        value: formatCount(inactive),
        icon: 'building',
        tone: 'danger',
        illustration: 'rejected',
        pct: Math.round((inactive / totalUsers) * 100),
        isTotal: false,
        support: `${Math.round((inactive / totalUsers) * 100)}% of total users`,
      },
      {
        label: 'Total businesses',
        value: formatCount(total),
        icon: 'building',
        tone: 'violet',
        illustration: 'businesses',
        pct: Math.round((total / totalUsers) * 100),
        isTotal: false,
        support: `${Math.round((total / totalUsers) * 100)}% of total users`,
      },
    ];
  });

  /**
   * The real count behind the Communication Center's "All Businesses"
   * audience option — that option used to say a hardcoded "(150)" that
   * never changed and never agreed with the real "Total Businesses" ring
   * stat sitting on the very same page.
   */
  protected readonly totalBusinessesCount = computed<number>(() =>
    this.store.isSeedData() ? this.store.businesses().length : (this.realRows() ?? []).length,
  );

  // A real Business's registration/contact fields — never a fabricated
  // dataset — with the owner's contact info joined through the real
  // `Applicant` (never guessed from the business name). Fields with no
  // `userCount` used to be `8 + (hash(id) % 16)`. Once the detail panel stopped
  // inventing staff, that hash sat beside a real "Active Users 1" and openly
  // contradicted it — 21 users claimed, one known. It is `null` now and renders
  // as a dash.
  //
  // `subdomain` is GONE (P-F3). It was `slugify(name)` + the LGU's own web domain
  // — a hostname invented on the LGU's REAL government domain, shown as a table
  // column, repeated in the detail panel, written into the CSV export, and
  // searchable. None of them resolve; the parent domain does, which is exactly
  // what made it plausible to anyone who read one.
  //
  // The API had already refused to serve it, in as many words: "leftovers from a
  // multi-tenant template" that "describe nothing in this domain", and inventing
  // one "would create a vocabulary the LGU never asked for and would then have to
  // keep". The add-business form even carried a "Subdomain Configuration" card
  // whose suffix still read `yourapp.gov.ph` — the template's own placeholder,
  // never edited.
  private toBusinessRow(b: Business): BusinessRow {
    const owner = this.store.getApplicant(b.ownerApplicantId);
    const parts = owner ? { firstName: owner.firstName, lastName: owner.lastName } : null;
    return {
      id: b.id,
      code: b.name,
      category: b.category,
      registrationNumber: b.registrationNumber,
      city: barangayLabel(b.barangay) || EMPTY,
      street: b.street || null,
      contactName: parts ? personName(parts) : EMPTY,
      contactSortName: parts ? personSortName(parts) : EMPTY,
      contactPhone: formatMobile(owner?.mobileNumber),
      contactAccountId: null,
      contactHasPhoto: false,
      dateCreated: b.dateRegistered,
      userCount: null,
      status: b.status,
    };
  }

  /** The real equivalent of `toBusinessRow` — from a `GET /staff/businesses` row, never fabricated. `userCount` stays `null`: the real route has no such column either. */
  private toRealBusinessRow(b: StaffBusinessRow): BusinessRow {
    const holder = b.owner.isRecordHolder === true;
    return {
      id: b.id,
      code: b.name,
      category: b.category,
      registrationNumber: b.registrationNumber,
      city: barangayLabel(b.barangay) || EMPTY,
      street: b.street || null,
      contactName: personName({ name: b.owner.name }),
      // API 5: the server's sorted name; an older server sends only `name`.
      contactSortName: personSortName({ name: b.owner.name, nameSort: b.owner.nameSort }),
      contactPhone: holder ? NO_ACCOUNT_YET : formatMobile(b.owner.mobileNumber),
      contactAccountId: holder ? null : b.owner.accountId,
      contactHasPhoto: !holder && b.owner.hasPhoto,
      dateCreated: b.dateRegistered,
      userCount: null,
      status: b.status === 'Active' ? 'Active' : 'Inactive',
      imported: b.imported ?? null,
      ownerIsHolder: holder,
    };
  }

  // ── Records before eBPCO (migration 069) ─────────────────────────────────

  /** Importing the registry and linking its businesses: the Records Officer, an Administrator, the Super Admin. */
  protected readonly canKeepRecords = computed(() => {
    const who = this.session.authority();
    return who !== null && ACTION_PERMISSIONS.keepRecords(who);
  });
  protected readonly importOpen = signal(false);
  /** The person the registry names, whose records the "Link to an account" panel shows. */
  protected readonly linkHolderId = signal<string | null>(null);

  protected async onRecordsChanged(): Promise<void> {
    await this.loadRealBusinesses();
    const open = this.selectedBusiness();
    if (open !== null) {
      const fresh = (this.realRows() ?? []).find((r) => r.id === open.id);
      if (fresh) this.selectedBusiness.set(this.toRealBusinessRow(fresh));
      await this.loadRealDetail(open.id);
    }
  }

  /** Ids removed via confirmDelete — hides a store-backed row from this view rather than mutating shared store data no method exists to delete. */
  private readonly hiddenIds = signal<ReadonlySet<string>>(new Set());

  /** On real data, sourced from `realRows()` (`GET /staff/businesses`) rather than the always-empty `store.businesses()`. A business created through this page's own "+ Business" wizard is a real `POST /staff/businesses` row, so it appears here only after `loadRealBusinesses()` refetches — no local overlay needed. */
  protected readonly businessRows = computed<BusinessRow[]>(() => {
    const hidden = this.hiddenIds();
    const serverRows = this.store.isSeedData()
      ? this.store.businesses().map((b) => this.toBusinessRow(b))
      : (this.realRows() ?? []).map((b) => this.toRealBusinessRow(b));
    return serverRows.filter((r) => !hidden.has(r.id));
  });
  protected readonly page = signal(1);
  protected readonly pageSize = 10;
  protected readonly searchTerm = signal('');

  protected readonly categoryFilter = signal<string>('All');
  protected readonly statusFilter = signal<'All' | 'Active' | 'Inactive'>('All');
  /** Where a business came from: the registry imported from before eBPCO, or registered in eBPCO (migration 069). */
  protected readonly sourceFilter = signal<'All' | 'imported' | 'live'>('All');
  // The server's eight categories (business-categories.ts): the one list the
  // Create and Edit forms offer. The stale six-value demo list is gone (ED-18).
  protected readonly REAL_CATEGORY_OPTIONS = REAL_CATEGORY_OPTIONS;
  /**
   * The filter offers the eight, plus any other category a row still holds
   * (the database allowed a ninth, "Wholesale", until it is checked and
   * dropped; the demo data has it too), so every row stays reachable.
   */
  protected readonly categoryOptions = computed<readonly string[]>(() => {
    const extra = new Set(this.businessRows().map((r) => r.category).filter((c) => c && !REAL_CATEGORY_OPTIONS.includes(c)));
    return [...REAL_CATEGORY_OPTIONS, ...[...extra].sort()];
  });

  /** The LGU this portal serves: its barangays, city and province are the only address a business filed with eBPCO can have (the server refuses any other). */
  protected readonly lgu = inject(LguSettings);
  /** For the Barangay dropdowns — the configured LGU's barangays, same as `application-intake.ts`. */
  protected readonly barangayOptions = this.lgu.barangays;
  /** ", <LGU>" after a barangay; nothing before an LGU is set up. */
  protected readonly lguNameSuffix = computed(() => (this.lgu.lguName() === '' ? '' : ', ' + this.lgu.lguName()));
  /** "San Jose, Batangas": the city and province of every business here (ED-13); "this LGU" before one is set up. */
  protected readonly lguPlace = computed(() => this.lgu.addressTail() || 'this LGU');
  /** The same with the region: "San Jose, Batangas (Region IV-A)". */
  protected readonly lguPlaceWithRegion = computed(() => {
    const region = this.lgu.regionShort();
    return region === '' ? this.lguPlace() : `${this.lguPlace()} (${region})`;
  });
  /** "<province>, <region>", or a dash. */
  protected readonly provinceRegion = computed(() =>
    [this.lgu.provinceName(), this.lgu.regionShort()].filter((part) => part !== '').join(', ') || '—');

  protected readonly activeFilterCount = computed(
    () => (this.categoryFilter() === 'All' ? 0 : 1) + (this.statusFilter() === 'All' ? 0 : 1)
      + (this.sourceFilter() === 'All' ? 0 : 1),
  );

  protected clearFilters(): void {
    this.categoryFilter.set('All');
    this.statusFilter.set('All');
    this.sourceFilter.set('All');
    this.page.set(1);
  }

  protected readonly filteredBusinessRows = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const category = this.categoryFilter();
    const status = this.statusFilter();
    const source = this.sourceFilter();
    return this.businessRows().filter((r) => {
      if (category !== 'All' && r.category !== category) return false;
      if (status !== 'All' && r.status !== status) return false;
      if (source !== 'All' && (source === 'imported') !== Boolean(r.imported)) return false;
      if (!term) return true;
      return (
        r.id.toLowerCase().includes(term) ||
        r.code.toLowerCase().includes(term) ||
        r.category.toLowerCase().includes(term) ||
        r.city.toLowerCase().includes(term) ||
        r.contactName.toLowerCase().includes(term) ||
        r.contactSortName.toLowerCase().includes(term)
      );
    });
  });

  protected readonly pagedBusinessRows = computed(() => {
    const start = (this.page() - 1) * this.pageSize;
    return this.filteredBusinessRows().slice(start, start + this.pageSize);
  });

  protected onSearchChange(): void {
    this.page.set(1);
  }

  protected readonly selectedBusiness = signal<BusinessRow | null>(null);
  protected readonly detailTab = signal<DetailTab>('overview');

  /** `GET /staff/businesses/:id`'s own `applications[]` — fetched fresh by `openDetail` on real data, since the store carries no real Business↔application link (see `businessRows`' own doc comment). `null` until fetched, or for a locally-created row that has no real record at all. Also the source for the real Edit form below — `BusinessRow` flattens barangay/city into one string and has no `street` at all, so the raw server shape is what the form actually needs. */
  protected readonly realDetail = signal<StaffBusinessDetail | null>(null);
  protected readonly realDetailError = signal<string | null>(null);

  private async loadRealDetail(businessId: string): Promise<void> {
    const result = await this.businessesApi.detail(businessId);
    if (result.kind === 'ok') {
      this.realDetail.set(result.detail);
      this.realDetailError.set(null);
    } else if (result.kind === 'not-found') {
      // A row created this session via "+ Business" has no real record —
      // expected, not an error; the Applications/Documents/Users/Activity
      // tabs simply stay empty for it.
      this.realDetail.set(null);
      this.realDetailError.set(null);
    } else {
      this.realDetail.set(null);
      this.realDetailError.set(
        result.kind === 'unavailable'
          ? "This deployment's business detail endpoint isn't reachable."
          : `Could not load this business's applications: ${result.message}`,
      );
    }
  }

  // ---- Real edit — PATCH /staff/businesses/:id ---------------------------
  // Until now nothing on either portal could correct a business already on
  // file: no PATCH route existed anywhere, staff or citizen, and this page's
  // own "Delete" was a documented, session-local fake (see confirmDelete's
  // own doc comment below). Edit is real-data only — a seed/local-demo row
  // has no server record to PATCH.

  private readonly session = inject(SessionService);

  /** Whether this officer may correct a business — the Records Officer and the super admin (`applications:write`). */
  protected readonly canEditBusiness = computed(() => {
    const who = this.session.authority();
    return who !== null && ACTION_PERMISSIONS.editBusiness(who);
  });

  protected readonly editingBusiness = signal(false);
  /** City and province are not here: always the LGU's own, from its settings (ED-13). */
  protected readonly editForm = signal<{
    name: string; category: string; street: string; barangay: string;
  } | null>(null);
  protected readonly savingEdit = signal(false);
  protected readonly editError = signal<string | null>(null);
  /** The business already holding a registration number the edit sent (409, API 28), linked beside the error. */
  protected readonly editTakenBusiness = signal<TakenBusiness | null>(null);

  protected startEditBusiness(): void {
    const detail = this.realDetail();
    if (!detail) return;
    this.editForm.set({
      name: detail.name, category: detail.category, street: detail.street ?? '', barangay: detail.barangay,
    });
    this.editError.set(null);
    this.editTakenBusiness.set(null);
    this.editingBusiness.set(true);
  }

  protected cancelEditBusiness(): void {
    this.editingBusiness.set(false);
    this.editForm.set(null);
    this.editError.set(null);
    this.editTakenBusiness.set(null);
  }

  protected async saveEditBusiness(): Promise<void> {
    const form = this.editForm();
    const row = this.selectedBusiness();
    if (!form || !row) return;
    // ED-08: what is checked is what is sent, trimmed with inner spaces
    // collapsed (the raw form used to go out after a trimmed check).
    const name = collapseSpaces(form.name);
    const street = collapseSpaces(form.street);
    if (!name || !street || !form.barangay.trim()) {
      this.editError.set('Please complete every required field.');
      return;
    }
    this.savingEdit.set(true);
    const result = await this.businessesApi.update(row.id, {
      name, category: form.category, street, barangay: form.barangay,
      // The LGU's own (ED-13): the server fixes both; an older one still requires them sent.
      city: this.lgu.lguName(), province: this.lgu.provinceName(),
    });
    this.savingEdit.set(false);
    if (result.kind !== 'done') {
      // The form stays open with what was typed; the server's own sentence says what to change.
      this.editError.set(result.kind === 'refused' || result.kind === 'failed' ? result.message : 'This deployment cannot accept a business edit right now.');
      this.editTakenBusiness.set(result.kind === 'refused' ? result.takenBusiness : null);
      return;
    }
    this.editingBusiness.set(false);
    this.editForm.set(null);
    this.toast.success('Business details updated.');
    this.showSaveNotices(result.warnings, false);
    await this.loadRealDetail(row.id);
    await this.loadRealBusinesses();
    // Keep the open detail row's own displayed fields (name/category/etc.)
    // in step with what was just saved, without requiring a re-click.
    this.selectedBusiness.set(this.toRealBusinessRow(result.row));
  }

  // ---- Real deactivate/reactivate — POST /staff/businesses/:id/(de|re)activate ----

  protected readonly changingBusinessStatus = signal(false);

  /** Reactivate is reversible and non-destructive, so it acts immediately — no confirm dialog, matching the Citizen Portal's own Deactivate/Reactivate UX (business-details.page.ts). Deactivate still goes through the existing confirm dialog below (requestDelete/confirmDelete) since it changes what an application against this business can do. */
  protected async reactivateBusiness(row: BusinessRow): Promise<void> {
    this.changingBusinessStatus.set(true);
    const result = await this.businessesApi.reactivate(row.id);
    this.changingBusinessStatus.set(false);
    if (result.kind !== 'done') {
      this.toast.error(result.kind === 'refused' || result.kind === 'failed' ? result.message : 'Could not reactivate this business.');
      return;
    }
    this.toast.success('Business reactivated.');
    await this.loadRealBusinesses();
    if (this.selectedBusiness()?.id === row.id) {
      this.selectedBusiness.set(this.toRealBusinessRow(result.row));
      await this.loadRealDetail(row.id);
    }
  }

  protected readonly businessDetail = computed(() => {
    const row = this.selectedBusiness();
    if (!row) return null;
    if (!this.store.isSeedData()) {
      const detail = this.realDetail();
      return buildRealBusinessDetail(row, detail?.applications ?? []);
    }
    // The canonical join — never the applicant's name, never fabricated.
    // A business created via this page's own wizard (not a real
    // ApplicationStore Business) simply has no linked applications yet.
    // Each application's real generated permit number (once one exists)
    // is resolved alongside it and kept distinct from the application id.
    const linked = this.store
      .applications()
      .filter((a) => a.businessId === row.id)
      .map((application) => ({
        application,
        permitNumber: this.store.getPermit(application.id)?.permitNumber ?? null,
      }));
    return buildBusinessDetail(row, linked);
  });

  /**
   * The row's Edit — the business opened straight into its edit form. View
   * and Edit used to be one button (owner, 2026-09-26); the form needs the
   * server's own record (street, barangay and city apart), so it opens once
   * that has loaded.
   */
  protected async openEdit(row: BusinessRow): Promise<void> {
    this.cancelEditBusiness();
    this.openDetail(row);
    if (this.store.isSeedData()) return;
    await this.loadRealDetail(row.id);
    if (this.selectedBusiness()?.id === row.id && this.realDetail() !== null) this.startEditBusiness();
  }

  openDetail(row: BusinessRow): void {
    this.selectedBusiness.set(row);
    this.detailTab.set('overview');
    this.view.set('detail');
    if (!this.store.isSeedData()) {
      this.realDetail.set(null);
      this.realDetailError.set(null);
      void this.loadRealDetail(row.id);
    }
  }

  protected selectDetailTab(tab: DetailTab): void {
    this.detailTab.set(tab);
  }

  // ---- Selection + delete ---------------------------------------------

  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  protected readonly deleteTarget = signal<BusinessRow | 'bulk' | null>(null);

  // ── Archive (2026-09-29): out of the list, kept on record, restorable ──
  private readonly teamsApi = inject(TeamsApi);
  protected readonly archiveTarget = signal<BusinessRow | null>(null);
  protected readonly archiving = signal(false);

  protected requestArchive(row: BusinessRow): void {
    this.archiveTarget.set(row);
  }

  protected async confirmArchive(reason: string): Promise<void> {
    const row = this.archiveTarget();
    if (!row || this.archiving()) return;
    this.archiveTarget.set(null);
    this.archiving.set(true);
    try {
      const result = await this.teamsApi.archive('business', row.id, reason);
      if (result.kind === 'done') {
        this.toast.success(`${row.code}: ${result.detail}`);
        await this.loadRealBusinesses();
        this.backToList();
      } else {
        this.toast.error(result.kind === 'unavailable' ? 'This server cannot archive businesses yet.' : result.message);
      }
    } finally {
      this.archiving.set(false);
    }
  }

  protected isSelected(row: BusinessRow): boolean {
    return this.selectedIds().has(row.id);
  }

  protected readonly allVisibleSelected = computed(() => {
    const visible = this.pagedBusinessRows();
    return visible.length > 0 && visible.every((row) => this.selectedIds().has(row.id));
  });

  protected toggleRowSelected(row: BusinessRow): void {
    this.selectedIds.update((current) => {
      const next = new Set(current);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  protected toggleSelectAll(): void {
    const visible = this.pagedBusinessRows();
    const allSelected = this.allVisibleSelected();
    this.selectedIds.update((current) => {
      const next = new Set(current);
      for (const row of visible) {
        if (allSelected) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  }

  protected requestDelete(row: BusinessRow): void {
    this.deleteTarget.set(row);
  }

  protected requestDeleteSelected(): void {
    this.deleteTarget.set('bulk');
  }

  protected cancelDelete(): void {
    this.deleteTarget.set(null);
  }

  /**
   * Real data: `POST /staff/businesses/:id/deactivate` — a real, persistent
   * status change (never a hard delete: `applications.business_id` is `on
   * delete restrict`, so the row survives regardless). Seed/local-demo data
   * keeps the old session-local hide, honestly worded as such, since there
   * is no server record behind it to change at all.
   */
  protected readonly deleteDialogMessage = computed(() => {
    const target = this.deleteTarget();
    if (this.store.isSeedData()) {
      if (target === 'bulk') {
        const n = this.selectedIds().size;
        return `This will hide ${plural(n, 'selected business', 'selected businesses')} from this view for the rest of your visit (it isn't a permanent delete in this prototype).`;
      }
      if (target) {
        return `This will hide ${target.code} (${target.id}) from this view for the rest of your visit (it isn't a permanent delete in this prototype).`;
      }
      return '';
    }
    if (target === 'bulk') {
      const n = this.selectedIds().size;
      return `This will mark ${plural(n, 'selected business', 'selected businesses')} Inactive. It stays on record and can be reactivated any time — this is not a delete. Refused for any business with an application still in progress.`;
    }
    if (target) {
      return `This will mark ${target.code} Inactive. It stays on record and can be reactivated any time — this is not a delete. Refused if it has an application still in progress.`;
    }
    return '';
  });

  protected async confirmDelete(): Promise<void> {
    const target = this.deleteTarget();
    if (!target) return;
    const idsToRemove = target === 'bulk' ? this.selectedIds() : new Set([target.id]);

    if (this.store.isSeedData()) {
      this.hiddenIds.update((current) => new Set([...current, ...idsToRemove]));
      this.selectedIds.update((current) => {
        const next = new Set(current);
        for (const id of idsToRemove) next.delete(id);
        return next;
      });
      this.deleteTarget.set(null);
      this.toast.success(
        idsToRemove.size === 1
          ? 'Business hidden from this view.'
          : `${plural(idsToRemove.size, 'business', 'businesses')} hidden from this view.`,
      );
      return;
    }

    this.changingBusinessStatus.set(true);
    const failed: string[] = [];
    for (const id of idsToRemove) {
      const result = await this.businessesApi.deactivate(id);
      if (result.kind !== 'done') failed.push(id);
    }
    this.changingBusinessStatus.set(false);
    await this.loadRealBusinesses();
    if (this.selectedBusiness() && idsToRemove.has(this.selectedBusiness()!.id)) {
      await this.loadRealDetail(this.selectedBusiness()!.id);
      const refreshed = (this.realRows() ?? []).find((r) => r.id === this.selectedBusiness()!.id);
      if (refreshed) this.selectedBusiness.set(this.toRealBusinessRow(refreshed));
    }
    this.selectedIds.update((current) => {
      const next = new Set(current);
      for (const id of idsToRemove) next.delete(id);
      return next;
    });
    this.deleteTarget.set(null);

    const succeeded = idsToRemove.size - failed.length;
    if (failed.length > 0) {
      this.toast.error(
        `${succeeded > 0 ? `${succeeded} deactivated. ` : ''}${failed.length} could not be deactivated — `
        + 'it may have an application still in progress.',
      );
    } else {
      this.toast.success(succeeded === 1 ? 'Business deactivated.' : `${plural(succeeded, 'business', 'businesses')} deactivated.`);
    }
  }

  // ---- Export -----------------------------------------------------------

  private businessCsvRow(row: BusinessRow) {
    return {
      'Registration no.': row.registrationNumber || EMPTY,
      Business: row.code,
      Category: row.category,
      Street: row.street ?? EMPTY,
      Location: row.city,
      // Exports write the sorted name, "Dela Cruz, Juan S. Jr." (API 5).
      Contact: row.contactSortName,
      Phone: row.contactPhone,
      'Date registered': row.dateCreated,
      Status: row.status,
      Source: row.imported ? `Imported · before eBPCO${row.imported.registerRef ? ` (${row.imported.registerRef})` : ''}` : 'Registered in eBPCO',
    };
  }

  protected exportVisible(): void {
    const rows = this.filteredBusinessRows();
    // `downloadCsv` writes nothing for an empty set, so "Exported 0 rows."
    // announced a file that was never created (same fix as System Logs').
    if (rows.length === 0) {
      this.toast.info('Nothing to export — no businesses match the current view.');
      return;
    }
    downloadCsv(
      'businesses',
      rows.map((row) => this.businessCsvRow(row)),
    );
    this.toast.success(`Exported ${plural(rows.length, 'row')}.`);
  }

  protected exportDetail(): void {
    const row = this.selectedBusiness();
    if (!row) {
      this.toast.error('No business selected to export.');
      return;
    }
    downloadCsv(`business-${row.id}`, [this.businessCsvRow(row)]);
    this.toast.success(`Exported ${row.code}.`);
  }

  /**
   * The 4 most recently-touched applications, each tied to its real
   * business — replaces a hardcoded list of 4 businesses with lorem-ipsum
   * body text and a May 2028 date (this app's data otherwise never leaves
   * 2026). `completedAt` (the server's own `application_transitions` audit
   * log, `application.model.ts`) is preferred as "when" a finished
   * application last moved; an in-progress one falls back to its real
   * filing date, since there is no bulk per-application "last touched"
   * timestamp available on this page without an N+1 fetch per row.
   */
  protected readonly recentActivity = computed<ActivityItem[]>(() => {
    const apps = this.store.applications();
    return apps
      .map((a) => ({ app: a, at: a.completedAt ?? a.dateValue }))
      .sort((x, y) => y.at.getTime() - x.at.getTime())
      .slice(0, 4)
      .map(({ app: a, at }) => ({
        name: a.businessName,
        text: a.completedAt
          ? `${a.permitType ?? 'Application'} reached ${a.lifecycleStatus}.`
          : `Filed a new ${a.permitType ?? 'permit'} application — currently ${a.lifecycleStatus}.`,
        // "Nov 4, 2026 · 4:00 PM" and "5 min ago" / "Yesterday" / the date (EV-07, EV-27).
        dateLabel: formatDateTime(at),
        agoLabel: timeAgo(at),
        color: '#a78bfa',
      }));
  });

  protected readonly announcementText = signal('');
  // A stable key, not the display string itself — that string embeds
  // `totalBusinessesCount()`, which changes as real data loads, and a
  // `[(ngModel)]` bound directly to that text would silently show no
  // option selected the moment the count it was initialized with stopped
  // matching the option's current rendered text.
  protected readonly announcementAudience = signal<'all' | 'active'>('all');
  protected readonly announcementError = signal('');
  protected readonly announcementSent = signal(false);
  protected readonly announcementSending = signal(false);
  /** How many real notification rows the last successful broadcast created — shown next to announcementSent rather than assumed from totalBusinessesCount(), since 'active' scopes to fewer than "all". */
  protected readonly announcementRecipientCount = signal(0);

  /**
   * A real `POST /staff/businesses/announcements` — one notification row per
   * business owner, not a local-only signal flip. Found live 2026-09-20:
   * this used to only clear the textarea and flip announcementSent, with
   * nothing ever sent anywhere.
   */
  async broadcastNotice(): Promise<void> {
    const message = this.announcementText().trim();
    if (!message) {
      this.announcementError.set('Write an announcement before broadcasting.');
      this.announcementSent.set(false);
      return;
    }
    this.announcementError.set('');
    this.announcementSent.set(false);
    this.announcementSending.set(true);
    try {
      const result = await this.businessesApi.broadcastAnnouncement(message, this.announcementAudience());
      if (result.kind === 'done') {
        this.announcementText.set('');
        this.announcementSent.set(true);
        this.announcementRecipientCount.set(result.recipientCount);
        this.toast.success(`Announcement sent to ${plural(result.recipientCount, 'business', 'businesses')}.`);
        return;
      }
      const detail = result.kind === 'refused' || result.kind === 'failed'
        ? result.message
        : 'This deployment cannot send announcements yet.';
      this.announcementError.set(detail);
      this.toast.error(detail);
    } finally {
      this.announcementSending.set(false);
    }
  }

  onAnnouncementChange(): void {
    this.announcementError.set('');
    this.announcementSent.set(false);
  }

  /**
   * Real monthly registrations, from the same `businessRows()` every other
   * widget on this page reads (real once `GET /staff/businesses` answers,
   * seed otherwise — see that computed's own doc comment) — a rolling
   * 12-month window ending this month, same shape as the Dashboard's own
   * `overviewChart`. This used to be a hardcoded illustrative array with
   * no connection to the real registrations shown everywhere else on this
   * page; a business genuinely registered this month now genuinely shows
   * up here.
   */
  protected readonly growthPoints = computed<GrowthPoint[]>(() => {
    const rows = this.businessRows();
    // Months in Manila time (EV-04): this month is the Manila month, and a
    // registration date is the Manila day, whatever the browser's time zone.
    const today = manilaToday();
    const thisYear = Number(today.slice(0, 4));
    const thisMonth = Number(today.slice(5, 7)) - 1;
    const months = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(Date.UTC(thisYear, thisMonth - (11 - i), 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      return { key, year: d.getUTCFullYear(), label: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) };
    });
    // A row whose date cannot be read ('Just now' on a demo row) belongs in
    // the current month's count, not silently dropped from the chart.
    const monthOf = (row: BusinessRow): string => (manilaDayOf(row.dateCreated) ?? today).slice(0, 7);
    return months.map(({ key, year, label }) => ({
      label,
      year,
      value: rows.filter((r) => monthOf(r) === key).length,
    }));
  });

  protected readonly growthPath = computed(() => {
    const pts = this.growthPoints();
    const maxVal = Math.max(...pts.map((p) => p.value), 1);
    const w = 1000;
    const h = 260;
    const stepX = w / (pts.length - 1);
    const coords = pts.map((p, i) => ({
      x: i * stepX,
      y: h - (p.value / maxVal) * h,
    }));
    return coords.map((c, i) => (i === 0 ? `M${c.x},${c.y}` : `L${c.x},${c.y}`)).join(' ');
  });

  protected readonly growthMarkers = computed(() => {
    const pts = this.growthPoints();
    const maxVal = Math.max(...pts.map((p) => p.value), 1);
    const w = 1000;
    const h = 260;
    const stepX = w / (pts.length - 1);
    return pts.map((p, i) => ({
      x: i * stepX,
      y: h - (p.value / maxVal) * h,
      label: p.label,
      year: p.year,
    }));
  });

  private readonly growthChartWrap = viewChild<ElementRef<HTMLDivElement>>('growthChartWrap');
  protected readonly hoveredGrowthIndex = signal<number | null>(null);

  protected readonly hoveredGrowthPoint = computed(() => {
    const i = this.hoveredGrowthIndex();
    if (i === null) return null;
    const marker = this.growthMarkers()[i];
    // Anchor the tooltip above the dot, but never let it rise past this
    // floor — otherwise a near-top point (a high growth value) floats the
    // tooltip up into the card header and behind the range filter.
    const tooltipY = Math.max(marker.y, 60);
    return { ...marker, tooltipY, value: this.growthPoints()[i].value };
  });

  protected onGrowthPointerMove(event: MouseEvent): void {
    const el = this.growthChartWrap()?.nativeElement;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    const n = this.growthPoints().length;
    const idx = Math.round(ratio * (n - 1));
    this.hoveredGrowthIndex.set(Math.min(Math.max(idx, 0), n - 1));
  }

  protected onGrowthPointerLeave(): void {
    this.hoveredGrowthIndex.set(null);
  }

  // The owner's name in four parts (ED-02): the one box split at the first
  // space ("Juan Santos Dela Cruz" became first "Juan", last "Santos Dela
  // Cruz"). Region, province and city selects are gone (ED-13): a business
  // registered here is in the LGU this portal serves (its settings).
  protected readonly newBusiness = {
    businessName: '',
    type: '',
    street: '',
    registrationNumber: '',
    dateRegistered: manilaDay(),
    ownerFirstName: '',
    ownerMiddleName: '',
    ownerLastName: '',
    /** '' = None. */
    ownerSuffix: '',
    contactEmail: '',
    contactPhone: '',
    barangay: '',
  };

  protected readonly creatingBusiness = signal(false);
  /**
   * Shown under the registration number box: it is required (a blank one was
   * sent as "PENDING", which the server refused with a confusing message), or
   * the server said it is already on record or is not a registration number.
   */
  protected readonly registrationNumberError = signal<string | null>(null);
  /** The business already holding the number (409, API 28), linked under the box; null otherwise. */
  protected readonly registrationTakenBy = signal<TakenBusiness | null>(null);

  selectSubTab(tab: SubTab): void {
    this.activeSubTab.set(tab);
  }

  // Recent Activity's own feed only ever holds these 4 seeded items —
  // System Logs already tracks this same kind of platform activity in
  // full, so "View All" goes there rather than padding this list with
  // invented rows.
  protected goToActivityLog(): void {
    this.router.navigateByUrl('/system-logs');
  }

  openCreate(): void {
    // Reset every time: an owner's email left over from a previous
    // registration this session would otherwise attach the next business to
    // that SAME owner rather than a blank one, silently.
    this.newBusiness.businessName = '';
    this.newBusiness.type = '';
    this.newBusiness.street = '';
    this.newBusiness.registrationNumber = '';
    this.newBusiness.dateRegistered = manilaDay();
    this.newBusiness.ownerFirstName = '';
    this.newBusiness.ownerMiddleName = '';
    this.newBusiness.ownerLastName = '';
    this.newBusiness.ownerSuffix = '';
    this.newBusiness.contactEmail = '';
    this.newBusiness.contactPhone = '';
    this.newBusiness.barangay = '';
    this.registrationNumberError.set(null);
    this.registrationTakenBy.set(null);
    this.saveNotices.set([]);
    this.view.set('create');
  }

  backToList(): void {
    // Opened as `/businesses/:id`: back to the plain list's own address.
    if (this.id()) {
      void this.router.navigateByUrl('/businesses');
      return;
    }
    this.view.set('list');
  }

  /**
   * `POST /staff/businesses` — a real registration, not a row pushed onto
   * this page's own list. The server resolves the owner's account (creating
   * one, with an unusable password — they claim it later through account
   * recovery, same as `StaffApplicationsApi.fileOnBehalf`) and applicant
   * record, then inserts the business under it, so a permit filed elsewhere
   * against this business links back to it correctly.
   */
  protected async createBusiness(): Promise<void> {
    // ED-08: the name and street are sent trimmed with inner spaces collapsed, as the server saves them.
    const name = collapseSpaces(this.newBusiness.businessName);
    if (!name) {
      this.toast.error('Enter a business name before creating this registration.');
      return;
    }
    if (!this.newBusiness.type) {
      this.toast.error('Select a business category before creating this registration.');
      return;
    }
    const street = collapseSpaces(this.newBusiness.street);
    if (!street) {
      this.toast.error('Enter the business address before creating this registration.');
      return;
    }
    if (!this.newBusiness.barangay) {
      this.toast.error('Select a barangay before creating this registration.');
      return;
    }
    // ED-37: required. A blank number used to go out as "PENDING", stored as
    // if it were one (or refused by the server with a message about digits).
    // Sent as typed (API 16): the server trims it and compares numbers by key.
    const registrationNumber = this.newBusiness.registrationNumber;
    if (!registrationNumber.trim()) {
      const message = 'Enter the DTI, SEC or CDA registration number from the certificate.';
      this.registrationNumberError.set(message);
      this.toast.error(message);
      return;
    }
    if (!this.newBusiness.dateRegistered) {
      this.toast.error('Enter the date this business was registered.');
      return;
    }
    // ED-02: the four name parts as typed, never a one-box name split here.
    const firstName = collapseSpaces(this.newBusiness.ownerFirstName);
    const middleName = collapseSpaces(this.newBusiness.ownerMiddleName);
    const lastName = collapseSpaces(this.newBusiness.ownerLastName);
    const suffix = this.newBusiness.ownerSuffix;
    if (!firstName) {
      this.toast.error("Enter the owner's first name before creating this registration.");
      return;
    }
    if (!lastName) {
      this.toast.error("Enter the owner's last name before creating this registration.");
      return;
    }
    const emailValidation = validateEmail(this.newBusiness.contactEmail);
    if (!emailValidation.valid) {
      this.toast.error(emailValidation.error ?? 'Enter a valid email address for the owner.');
      return;
    }
    // Optional — but a NON-empty value should be a real Philippine mobile
    // number, same rule and message the Applications intake wizard's
    // conceptually identical field already enforces. Blank is sent as
    // nothing, never a placeholder such as "Not provided" (ED-37).
    const phoneValidation = validateMobileNumber(this.newBusiness.contactPhone, false);
    if (!phoneValidation.valid) {
      this.toast.error(phoneValidation.error ?? 'Enter a valid contact number.');
      return;
    }

    this.registrationNumberError.set(null);
    this.registrationTakenBy.set(null);
    this.creatingBusiness.set(true);
    try {
      const result = await this.businessesApi.create({
        owner: {
          firstName,
          // Left out when empty or None, so a server that does not know these yet is not refused for nothing.
          ...(middleName ? { middleName } : {}),
          lastName,
          ...(suffix ? { suffix } : {}),
          email: emailValidation.normalized,
          mobileNumber: phoneValidation.normalized || undefined,
        },
        business: {
          name,
          category: this.newBusiness.type,
          street,
          barangay: this.newBusiness.barangay,
          city: this.lgu.lguName(),
          province: this.lgu.provinceName(),
          registrationNumber,
          dateRegistered: this.newBusiness.dateRegistered,
        },
      });

      if (result.kind === 'done') {
        this.toast.success(
          result.ownerNextStep ? `"${name}" registered. ${result.ownerNextStep}` : `"${name}" registered.`,
        );
        this.showSaveNotices(result.warnings, result.ownerNameUnsure);
        await this.loadRealBusinesses();
        this.view.set('list');
        this.page.set(1);
      } else if (result.kind === 'unavailable') {
        this.toast.error('Business registration is not available right now.');
      } else {
        // The form stays open with everything typed. A number already on
        // record (409) or not a registration number is said beside its box too.
        if (result.kind === 'refused' && result.registrationNumberProblem) {
          this.registrationNumberError.set(result.registrationNumberProblem);
          this.registrationTakenBy.set(result.takenBusiness);
        }
        this.toast.error(result.message);
      }
    } finally {
      this.creatingBusiness.set(false);
    }
  }
}
