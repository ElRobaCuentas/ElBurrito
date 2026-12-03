const PREFIX = '[PROFILE_DEBUG]';
const MAX_TEXT_LENGTH = 220;

type DebugValue = string | number | boolean | null | undefined | string[];
type DebugDetails = Record<string, DebugValue>;

const sanitizeText = (value: string): string => {
  const sanitized = value
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
    .replace(/[A-Za-z0-9_-]{20,}/g, '[REDACTED]');
  return sanitized.length > MAX_TEXT_LENGTH
    ? `${sanitized.slice(0, MAX_TEXT_LENGTH)}…`
    : sanitized;
};

const sanitizeCode = (value: unknown): string | null => {
  if (typeof value === 'string' || typeof value === 'number') {
    return sanitizeText(String(value));
  }
  return null;
};

export const describeError = (error: unknown) => {
  if (!(error instanceof Error)) {
    return {
      errorName: typeof error,
      errorCode: null,
      nativeErrorCode: null,
      errorMessage: 'non-error-value',
    };
  }
  const nativeError = error as Error & { code?: unknown; nativeErrorCode?: unknown };
  return {
    errorName: sanitizeText(nativeError.name || 'Error'),
    errorCode: sanitizeCode(nativeError.code),
    nativeErrorCode: sanitizeCode(nativeError.nativeErrorCode),
    errorMessage: sanitizeText(nativeError.message || ''),
  };
};

export const profileDebug = (event: string, details: DebugDetails = {}) => {
  if (!__DEV__) return;
  try {
    console.log(`${PREFIX} ${event} ${JSON.stringify(details)}`);
  } catch {
    console.log(`${PREFIX} ${event}`);
  }
};
