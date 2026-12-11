import { isExpectedError } from '@forge/api';

/**
 * An error we expect and want to explain to the user, such as "no attachment".
 * `code` is a stable string the frontend can check; `message` is safe to display.
 */
export class AppError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

/**
 * Wraps a resolver so it always answers with one of:
 *   { ok: true, data }
 *   { ok: false, error: { code, message } }
 *
 * Why: if a Forge resolver throws, the UI tends to sit on its loading state and
 * the user never learns what went wrong. Returning the error as data avoids that.
 */
export const safeResolver = (name, fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (error) {
    // When a user hasn't yet allowed the app to act on their behalf, Forge
    // throws a special error that triggers the "Allow access" prompt.
    // We must let that one through.
    if (isExpectedError(error)) {
      throw error;
    }

    if (error instanceof AppError) {
      console.warn(`[${name}] ${error.code}`);
      return { ok: false, error: { code: error.code, message: error.message } };
    }

    // Anything else is a bug or a platform problem. Log only the error's name and
    // message (never file contents or lab rows) and show a generic message.
    console.error(`[${name}] unexpected ${error.name}: ${error.message}`);
    return {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' },
    };
  }
};
