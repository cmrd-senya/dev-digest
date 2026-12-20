import { LlmTimeoutError } from './deadline.js';

/**
 * Idle / first-token watchdog for a streamed model response (SPEC-05 AC-45…AC-47).
 * `start()` arms the first-token timer; each content chunk calls `content()`, which
 * drops the first-token timer and re-arms the idle timer. Only timers, no I/O.
 */
export class IdleWatch {
  private firstTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly opts: {
      idleMs: number;
      firstTokenMs: number;
      onTimeout: (err: LlmTimeoutError) => void;
    },
  ) {}

  start(): void {
    this.stop();
    this.firstTimer = setTimeout(() => {
      this.firstTimer = undefined;
      this.opts.onTimeout(new LlmTimeoutError(this.opts.firstTokenMs, 'first-token'));
    }, this.opts.firstTokenMs);
  }

  content(): void {
    if (this.firstTimer !== undefined) {
      clearTimeout(this.firstTimer);
      this.firstTimer = undefined;
    }
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      this.opts.onTimeout(new LlmTimeoutError(this.opts.idleMs, 'idle'));
    }, this.opts.idleMs);
  }

  /** Clear both timers; idempotent. */
  stop(): void {
    if (this.firstTimer !== undefined) clearTimeout(this.firstTimer);
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.firstTimer = undefined;
    this.idleTimer = undefined;
  }
}
