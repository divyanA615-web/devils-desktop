// Shared error types and codes for Devil's Desktop

export enum ErrorCode {
  // Network/Connection errors
  NETWORK_ERROR = "NETWORK_ERROR",
  CONNECTION_TIMEOUT = "CONNECTION_TIMEOUT",
  CONNECTION_REFUSED = "CONNECTION_REFUSED",
  
  // Authentication errors
  AUTH_FAILED = "AUTH_FAILED",
  INVALID_API_KEY = "INVALID_API_KEY",
  TOKEN_EXPIRED = "TOKEN_EXPIRED",
  
  // Provider errors
  PROVIDER_UNAVAILABLE = "PROVIDER_UNAVAILABLE",
  MODEL_UNAVAILABLE = "MODEL_UNAVAILABLE",
  RATE_LIMITED = "RATE_LIMITED",
  QUOTA_EXCEEDED = "QUOTA_EXCEEDED",
  
  // Request errors
  INVALID_REQUEST = "INVALID_REQUEST",
  REQUEST_TOO_LARGE = "REQUEST_TOO_LARGE",
  CONTEXT_LENGTH_EXCEEDED = "CONTEXT_LENGTH_EXCEEDED",
  
  // Tool/MCP errors
  TOOL_EXECUTION_FAILED = "TOOL_EXECUTION_FAILED",
  TOOL_TIMEOUT = "TOOL_TIMEOUT",
  TOOL_NOT_FOUND = "TOOL_NOT_FOUND",
  MCP_SERVER_ERROR = "MCP_SERVER_ERROR",
  MCP_CONNECTION_FAILED = "MCP_CONNECTION_FAILED",
  
  // Supabase/Cloud errors
  CLOUD_NOT_CONFIGURED = "CLOUD_NOT_CONFIGURED",
  CLOUD_NOT_SIGNED_IN = "CLOUD_NOT_SIGNED_IN",
  CLOUD_SYNC_FAILED = "CLOUD_SYNC_FAILED",
  CLOUD_CONFLICT = "CLOUD_CONFLICT",
  OFFLINE_QUEUE_FULL = "OFFLINE_QUEUE_FULL",
  
  // Validation errors
  INVALID_CONFIG = "INVALID_CONFIG",
  INVALID_JSON = "INVALID_JSON",
  SCHEMA_VALIDATION_FAILED = "SCHEMA_VALIDATION_FAILED",
  
  // Generic
  UNKNOWN_ERROR = "UNKNOWN_ERROR",
  INTERNAL_ERROR = "INTERNAL_ERROR",
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode?: number;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;
  public readonly timestamp: string;
  public readonly provider?: string;

  constructor(
    code: ErrorCode,
    message: string,
    options: {
      statusCode?: number;
      retryable?: boolean;
      details?: Record<string, unknown>;
      provider?: string;
      cause?: Error;
    } = {}
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = options.statusCode;
    this.retryable = options.retryable ?? this.isRetryableByDefault(code);
    this.details = options.details;
    this.provider = options.provider;
    this.timestamp = new Date().toISOString();
    if (options.cause) this.cause = options.cause;
  }

  private isRetryableByDefault(code: ErrorCode): boolean {
    return [
      ErrorCode.NETWORK_ERROR,
      ErrorCode.CONNECTION_TIMEOUT,
      ErrorCode.CONNECTION_REFUSED,
      ErrorCode.PROVIDER_UNAVAILABLE,
      ErrorCode.RATE_LIMITED,
      ErrorCode.MCP_CONNECTION_FAILED,
      ErrorCode.CLOUD_SYNC_FAILED,
      ErrorCode.TOOL_TIMEOUT,
    ].includes(code);
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      retryable: this.retryable,
      details: this.details,
      timestamp: this.timestamp,
      provider: this.provider,
      stack: this.stack,
    };
  }

  static fromUnknown(error: unknown, defaultCode: ErrorCode = ErrorCode.UNKNOWN_ERROR, provider?: string): AppError {
    if (error instanceof AppError) return error;
    if (error instanceof Response) {
      // Classify by status code
      let code = ErrorCode.PROVIDER_UNAVAILABLE;
      if (error.status === 401 || error.status === 403) code = ErrorCode.AUTH_FAILED;
      else if (error.status === 429) code = ErrorCode.RATE_LIMITED;
      else if (error.status >= 500) code = ErrorCode.PROVIDER_UNAVAILABLE;
      else if (error.status >= 400) code = ErrorCode.INVALID_REQUEST;
      
      return new AppError(
        code,
        `HTTP ${error.status}: ${error.statusText}`,
        { statusCode: error.status, provider, retryable: code === ErrorCode.RATE_LIMITED || code === ErrorCode.PROVIDER_UNAVAILABLE }
      );
    }
    if (error instanceof Error) {
      // Check for fetch/network errors
      if (error.name === "TypeError" && error.message.includes("fetch")) {
        return new AppError(ErrorCode.NETWORK_ERROR, error.message, { provider, cause: error });
      }
      if (error.name === "AbortError") {
        return new AppError(ErrorCode.CONNECTION_TIMEOUT, "Request timed out", { provider, cause: error });
      }
      return new AppError(defaultCode, error.message, { provider, cause: error });
    }
    return new AppError(defaultCode, String(error), { provider });
  }
}

export interface RetryOptions {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
  retryableCodes?: ErrorCode[];
  onRetry?: (attempt: number, error: AppError) => void;
}

export const DEFAULT_RETRY_OPTIONS: RetryOptions = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
  backoffMultiplier: 2,
  retryableCodes: [
    ErrorCode.NETWORK_ERROR,
    ErrorCode.CONNECTION_TIMEOUT,
    ErrorCode.CONNECTION_REFUSED,
    ErrorCode.PROVIDER_UNAVAILABLE,
    ErrorCode.RATE_LIMITED,
    ErrorCode.MCP_CONNECTION_FAILED,
    ErrorCode.CLOUD_SYNC_FAILED,
  ],
};

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {}
): Promise<T> {
  const opts = { ...DEFAULT_RETRY_OPTIONS, ...options };
  let lastError: AppError | undefined;
  
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const appError = AppError.fromUnknown(error);
      lastError = appError;
      
      const isRetryable = opts.retryableCodes?.includes(appError.code) ?? appError.retryable;
      
      if (!isRetryable || attempt === opts.maxRetries) {
        throw appError;
      }
      
      const delay = Math.min(
        opts.baseDelayMs * Math.pow(opts.backoffMultiplier, attempt),
        opts.maxDelayMs
      );
      
      // Add jitter (±25%)
      const jitter = delay * (0.75 + Math.random() * 0.5);
      
      opts.onRetry?.(attempt + 1, appError);
      
      await new Promise((resolve) => setTimeout(resolve, jitter));
    }
  }
  
  throw lastError;
}

export interface ProviderHealth {
  provider: string;
  healthy: boolean;
  latencyMs?: number;
  lastCheck: string;
  error?: string;
  consecutiveFailures: number;
}

export interface FallbackConfig {
  mode: "auto" | "manual" | "none";
  priority: string[];
  maxRetriesPerProvider: number;
}

export const DEFAULT_FALLBACK_CONFIG: FallbackConfig = {
  mode: "auto",
  priority: ["nvidia", "openrouter", "groq", "together"],
  maxRetriesPerProvider: 1,
};