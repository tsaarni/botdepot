/** Agent requests that wait for the user's answer, such as permission and input requests. */

interface Pending<Request, Answer> {
  request: Request;
  resolve: (answer: Answer) => void;
}

/**
 * Open requests by id, each holding the agent's promise for its answer. Calls `onChange` after
 * every change to the set of open requests.
 */
export class PendingRequests<Request, Answer> {
  private readonly pending = new Map<string, Pending<Request, Answer>>();
  private readonly cancelled: Answer;
  private readonly onChange: () => void;

  /** `cancelled` answers every request that `clear()` drops. */
  constructor(cancelled: Answer, onChange: () => void) {
    this.cancelled = cancelled;
    this.onChange = onChange;
  }

  get size(): number {
    return this.pending.size;
  }

  requests(): Request[] {
    return [...this.pending.values()].map((p) => p.request);
  }

  /** Open `request` as `id`; the promise settles when it is answered or cleared. */
  add(id: string, request: Request): Promise<Answer> {
    return new Promise<Answer>((resolve) => {
      this.pending.set(id, { request, resolve });
      this.onChange();
    });
  }

  /** Answer request `id` with `answer(request)`. Returns false when it is not open. */
  answer(id: string, answer: (request: Request) => Answer): boolean {
    const pending = this.pending.get(id);
    if (!pending) return false;
    const value = answer(pending.request);
    this.pending.delete(id);
    pending.resolve(value);
    this.onChange();
    return true;
  }

  /** Answer every open request that `match` accepts with `answer`. Returns whether any was open. */
  answerWhere(match: (request: Request) => boolean, answer: Answer): boolean {
    let changed = false;
    for (const [id, pending] of this.pending) {
      if (!match(pending.request)) continue;
      this.pending.delete(id);
      pending.resolve(answer);
      changed = true;
    }
    if (changed) this.onChange();
    return changed;
  }

  /** Cancel every open request. Returns whether any was open. */
  clear(): boolean {
    return this.answerWhere(() => true, this.cancelled);
  }
}
