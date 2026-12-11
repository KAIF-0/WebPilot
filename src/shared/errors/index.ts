export class AppError extends Error {
  code: string;
  recovery: string;
  details?: unknown;
  constructor(code: string, message: string, recovery: string, details?: unknown) {
    super(message);
    this.code = code; this.recovery = recovery; this.details = details;
  }
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try { return JSON.stringify(err); } catch { return 'Unknown error'; }
}

export function errorToUser(err: unknown): { code: string; message: string; recovery: string } {
  if (err instanceof AppError) return { code: err.code, message: err.message, recovery: err.recovery };
  const msg = toErrorMessage(err);
  return { code: 'UNKNOWN_ERROR', message: msg, recovery: 'Try again. If it keeps failing, stop the task and check Settings or the page.' };
}
