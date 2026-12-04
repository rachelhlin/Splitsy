import Anthropic from "@anthropic-ai/sdk";

// Vercel stops the function at 60s (vercel.json). Each request gets one budget that covers
// every Claude call and the SDK's retries, enforced with an abort signal.
export const REQUEST_BUDGET_MS = 50_000;

export class Deadline {
  private readonly end: number;
  constructor(ms: number = REQUEST_BUDGET_MS, private readonly now: () => number = Date.now) {
    this.end = now() + ms;
  }

  remaining(): number {
    return Math.max(0, this.end - this.now());
  }

  // options for one messages.create call: can't outlive the deadline, retries included
  callOptions(perCallMs = 25_000): { timeout: number; maxRetries: number; signal: AbortSignal } {
    const left = this.remaining();
    return {
      timeout: Math.min(perCallMs, left),
      // retry only with time to spare; the signal still caps the total
      maxRetries: left > perCallMs + 10_000 ? 1 : 0,
      signal: AbortSignal.timeout(Math.max(1, left)),
    };
  }
}

export const isDeadlineError = (error: unknown) =>
  error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError;
