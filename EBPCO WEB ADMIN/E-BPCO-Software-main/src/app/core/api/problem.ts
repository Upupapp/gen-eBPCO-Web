/**
 * RFC 9457 Problem Details, which is what this API answers failures with.
 *
 * Modelled rather than treated as an opaque error, because the fields carry
 * things a portal has to show: `detail` is written for the person reading the
 * screen, and `fieldErrors` says which input was wrong. An interceptor that
 * reduced all of this to "request failed" would throw away the only part the
 * officer can act on.
 */
export interface FieldError {
  /** JSON Pointer into the request body. */
  readonly pointer: string;
  readonly message: string;
}

export interface Problem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail?: string;
  readonly fieldErrors?: readonly FieldError[];
  readonly correlationId?: string;
  /**
   * Extension members some refusals carry at the top level. A 409 for a
   * registration number already on record (API 28) says `reason:
   * 'registration-taken'` and names the business holding it. Absent from an
   * older server.
   */
  readonly reason?: string;
  readonly businessId?: string;
  readonly businessName?: string;
}

/** Thrown by the client so callers can catch a shape rather than inspect a status. */
export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    // `detail` where the server wrote one for a reader; `title` otherwise.
    // Never the raw status text, which tells an officer nothing.
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
  }

  get status(): number {
    return this.problem.status;
  }
}

const PROBLEM_KEYS = ['type', 'title', 'status'] as const;

/**
 * Recognises a Problem Details body without trusting it.
 *
 * A 500 from a proxy is HTML, and a gateway timeout may be plain text; both
 * arrive on the same error path as a real problem document. Anything that is
 * not recognisably one becomes a synthetic problem carrying the status, so a
 * caller never has to distinguish "the API said no" from "something between us
 * said no".
 */
export function toProblem(status: number, body: unknown): Problem {
  if (typeof body === 'object' && body !== null
    && PROBLEM_KEYS.every((key) => key in (body as Record<string, unknown>))) {
    // The server's own field is `errors` (see `problem-details.filter.ts`),
    // not `fieldErrors` — this portal has always called it the latter, and
    // until now nothing had actually read the field back off a real response
    // to notice the two names never matched. `fieldErrors` stays the name on
    // this side of the boundary; only the read here changes.
    const raw = body as Problem & { readonly errors?: readonly FieldError[] };
    return { ...raw, fieldErrors: raw.fieldErrors ?? raw.errors };
  }
  return {
    type: 'about:blank',
    title: status === 0 ? 'The server could not be reached' : 'The request failed',
    status,
    ...(status === 0
      ? { detail: 'Check your connection, or whether the API is running.' }
      : {}),
  };
}

/**
 * The words a person can act on: a validation refusal's title is only "The
 * request did not validate"; its first field message says what to fix, e.g.
 * "A name cannot be an email address. Enter the person's name." (API change 7).
 */
export function readableProblemMessage(error: ApiError): string {
  const field = error.problem.fieldErrors?.find((fieldError) => fieldError.message.trim() !== '');
  return field?.message ?? error.message;
}

/** The business already holding a registration number, as a 409 names it. */
export interface TakenBusiness {
  readonly id: string;
  readonly name: string;
}

/**
 * The business a 409 says already holds the registration number (API 28),
 * so the screen can link to it; null for any other refusal, and from an
 * older server that only wrote the sentence.
 */
export function registrationTakenBy(error: ApiError): TakenBusiness | null {
  const { status, reason, businessId, businessName } = error.problem;
  if (status !== 409 || reason !== 'registration-taken') return null;
  if (typeof businessId !== 'string' || businessId === '') return null;
  return { id: businessId, name: typeof businessName === 'string' && businessName.trim() !== '' ? businessName : 'that business' };
}
