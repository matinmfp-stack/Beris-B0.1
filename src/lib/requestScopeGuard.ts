/**
 * Prevents late async UI responses from crossing authenticated business scopes.
 *
 * This is a client-side stale-result guard only. Server-side authorization and
 * tenant scoping remain authoritative for every API request.
 */
export class RequestScopeGuard {
  private generation = 0;

  /** Start a new authenticated scope and return its generation token. */
  begin(): number {
    this.generation += 1;
    return this.generation;
  }

  /** Capture the currently active scope for an asynchronous operation. */
  capture(): number {
    return this.generation;
  }

  /** Check whether an asynchronous result still belongs to the active scope. */
  isCurrent(token: number): boolean {
    return Number.isSafeInteger(token) && token === this.generation;
  }

  /** Invalidate every outstanding operation from the previous scope. */
  invalidate(): void {
    this.generation += 1;
  }
}
