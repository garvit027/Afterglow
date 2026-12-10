export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function invalid(message: string): never {
  throw new ApiError(400, 'VALIDATION_ERROR', message);
}

export function isUniqueViolation(error: unknown) {
  return error instanceof Error && 'errcode' in error && error.errcode === 2067;
}
