import { Injectable, computed, signal } from '@angular/core';

/**
 * The provider's own session, kept apart from a municipality's.
 *
 * A separate store and separate storage keys, not a second field on
 * `TokenStore`. The two tokens are not interchangeable — they carry different
 * JWT audiences and the API pins each — so holding them in one place would
 * invite exactly the mistake the audiences exist to prevent: sending one where
 * the other belongs and getting a 401 nobody can explain.
 *
 * `sessionStorage` for the same reason the staff store uses it: this console is
 * opened on whatever machine is to hand, and a token that outlives the tab is a
 * token the next person inherits.
 */
const ACCESS = 'ebpco.platform.access';
const ROLE = 'ebpco.platform.role';

@Injectable({ providedIn: 'root' })
export class PlatformTokenStore {
  private readonly _access = signal<string | null>(read(ACCESS));
  private readonly _role = signal<string | null>(read(ROLE));

  readonly role = computed(() => this._role());
  readonly hasSession = computed(() => this._access() !== null);

  access(): string | null {
    return this._access();
  }

  set(token: string, role: string): void {
    this._access.set(token);
    this._role.set(role);
    write(ACCESS, token);
    write(ROLE, role);
  }

  clear(): void {
    this._access.set(null);
    this._role.set(null);
    remove(ACCESS);
    remove(ROLE);
  }
}

// Storage can throw outright in a locked-down browser, and a console that
// refuses to load because of it would be worse than one that forgets.
function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // In-memory only for this tab. The signal above is still the source of
    // truth, so the session works until the tab is closed.
  }
}

function remove(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Nothing to do: the signal has already been cleared, which is what every
    // `hasSession` check reads.
  }
}
