export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(code, message, details = null) {
  return new AppError(400, code, message, details);
}

export function notFound(code, message) {
  return new AppError(404, code, message);
}

export function conflict(code, message, details = null) {
  return new AppError(409, code, message, details);
}

