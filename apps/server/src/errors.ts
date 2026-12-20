export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} not found`);
export const forbidden = (message = 'Your role does not allow this') => new HttpError(403, 'forbidden', message);
export const conflict = (message: string, details?: unknown) => new HttpError(409, 'conflict', message, details);
export const invalid = (message: string, details?: unknown) => new HttpError(422, 'invalid', message, details);
