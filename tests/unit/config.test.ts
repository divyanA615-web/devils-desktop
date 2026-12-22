import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_CONFIG, FREE_PROVIDERS, deepMerge } from "@shared/config.js";
import { AppError, ErrorCode, withRetry, DEFAULT_RETRY_OPTIONS, DEFAULT_FALLBACK_CONFIG } from "@shared/errors.js";

describe("Shared Config", () => {
  describe("DEFAULT_CONFIG", () => {
    it("should have correct default values", () => {
      expect(DEFAULT_CONFIG.provider).toBe("nvidia");
      expect(DEFAULT_CONFIG.modes).toEqual({ "10x": false, accountable: false, godmod: false });
      expect(DEFAULT_CONFIG.providers.nvidia.apiKey).toBe("");
      expect(DEFAULT_CONFIG.systemPrompt).toContain("Devil's Desktop");
      expect(DEFAULT_CONFIG.supabase.url).toBe("");
      expect(DEFAULT_CONFIG.mcpServers).toEqual({});
    });

    it("should have nvidia provider with models", () => {
      expect(FREE_PROVIDERS.nvidia).toBeDefined();
      expect(FREE_PROVIDERS.nvidia.format).toBe("openai");
      expect(FREE_PROVIDERS.nvidia.models.length).toBeGreaterThan(0);
      expect(FREE_PROVIDERS.nvidia.defaultModel).toBe("meta/llama-3.1-8b-instruct");
    });

    it("should have all expected providers", () => {
      const expectedProviders = ["nvidia", "anthropic", "openai", "openrouter", "groq", "together", "ollama"];
      for (const p of expectedProviders) {
        expect(FREE_PROVIDERS[p]).toBeDefined();
        expect(FREE_PROVIDERS[p].models.length).toBeGreaterThan(0);
      }
    });
  });

  describe("deepMerge", () => {
    it("should merge nested objects", () => {
      const target = { a: { b: 1, c: 2 }, d: 3 };
      const source = { a: { b: 10 }, e: 4 };
      const result = deepMerge(target, source);
      expect(result).toEqual({ a: { b: 10, c: 2 }, d: 3, e: 4 });
    });

    it("should not modify original objects", () => {
      const target = { a: { b: 1 } };
      const source = { a: { c: 2 } };
      deepMerge(target, source);
      expect(target.a).not.toHaveProperty("c");
    });

    it("should handle arrays correctly", () => {
      const target = { arr: [1, 2] };
      const source = { arr: [3, 4] };
      const result = deepMerge(target, source);
      expect(result.arr).toEqual([3, 4]); // arrays are replaced, not merged
    });

    it("should handle undefined values", () => {
      const target = { a: 1, b: 2 };
      const source = { a: undefined, c: 3 };
      const result = deepMerge(target, source);
      expect(result).toEqual({ a: 1, b: 2, c: 3 });
    });
  });
});

describe("Shared Errors", () => {
  describe("AppError", () => {
    it("should create error with code and defaults", () => {
      const error = new AppError(ErrorCode.NETWORK_ERROR, "Connection failed");
      expect(error.code).toBe(ErrorCode.NETWORK_ERROR);
      expect(error.message).toBe("Connection failed");
      expect(error.retryable).toBe(true);
      expect(error.timestamp).toBeDefined();
    });

    it("should set retryable based on code", () => {
      const retryable = new AppError(ErrorCode.RATE_LIMITED, "Rate limited");
      const nonRetryable = new AppError(ErrorCode.AUTH_FAILED, "Auth failed");
      expect(retryable.retryable).toBe(true);
      expect(nonRetryable.retryable).toBe(false);
    });

    it("should allow overriding retryable", () => {
      const error = new AppError(ErrorCode.AUTH_FAILED, "Auth failed", { retryable: true });
      expect(error.retryable).toBe(true);
    });

    it("should serialize to JSON", () => {
      const error = new AppError(ErrorCode.TOOL_TIMEOUT, "Tool timed out", {
        provider: "mcp",
        details: { server: "filesystem", timeoutMs: 30000 },
      });
      const json = error.toJSON();
      expect(json.code).toBe(ErrorCode.TOOL_TIMEOUT);
      expect(json.provider).toBe("mcp");
      expect(json.details).toEqual({ server: "filesystem", timeoutMs: 30000 });
    });

    it("should include stack trace in JSON", () => {
      const error = new AppError(ErrorCode.UNKNOWN_ERROR, "Unknown");
      const json = error.toJSON();
      expect(json.stack).toBeDefined();
    });
  });

  describe("AppError.fromUnknown", () => {
    it("should return AppError as-is", () => {
      const original = new AppError(ErrorCode.NETWORK_ERROR, "Original");
      const result = AppError.fromUnknown(original);
      expect(result).toBe(original);
    });

    it("should wrap native Error", () => {
      const original = new Error("Native error");
      const result = AppError.fromUnknown(original, ErrorCode.UNKNOWN_ERROR);
      expect(result).toBeInstanceOf(AppError);
      expect(result.message).toBe("Native error");
      expect(result.code).toBe(ErrorCode.UNKNOWN_ERROR);
      expect(result.cause).toBe(original);
    });

    it("should detect fetch errors", () => {
      const original = new TypeError("Failed to fetch");
      const result = AppError.fromUnknown(original);
      expect(result.code).toBe(ErrorCode.NETWORK_ERROR);
    });

    it("should detect timeout errors", () => {
      const original = new DOMException("Aborted", "AbortError");
      const result = AppError.fromUnknown(original);
      expect(result.code).toBe(ErrorCode.CONNECTION_TIMEOUT);
    });

    it("should handle string errors", () => {
      const result = AppError.fromUnknown("String error");
      expect(result.code).toBe(ErrorCode.UNKNOWN_ERROR);
      expect(result.message).toBe("String error");
    });

    it("should handle Response objects", () => {
      const response = new Response(null, { status: 429, statusText: "Too Many Requests" });
      const result = AppError.fromUnknown(response, ErrorCode.UNKNOWN_ERROR, "test-provider");
      expect(result.code).toBe(ErrorCode.RATE_LIMITED);
      expect(result.provider).toBe("test-provider");
      expect(result.statusCode).toBe(429);
    });
  });
});

describe("Retry Logic", () => {
  it("should succeed on first attempt", async () => {
    const fn = vi.fn().mockResolvedValue("success");
    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1 });
    expect(result).toBe("success");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("should not retry non-retryable errors", async () => {
    const fn = vi.fn().mockRejectedValue(new AppError(ErrorCode.AUTH_FAILED, "Invalid key"));
    
    await expect(withRetry(fn, { maxRetries: 3, baseDelayMs: 1 })).rejects.toThrow(AppError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("should call onRetry callback", async () => {
    const onRetry = vi.fn();
    const fn = vi.fn()
      .mockRejectedValueOnce(new AppError(ErrorCode.NETWORK_ERROR, "Fail 1"))
      .mockResolvedValue("success");
    
    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, onRetry });
    
    expect(result).toBe("success");
    expect(onRetry).toHaveBeenCalledWith(1, expect.any(AppError));
  });

  it("should handle retries correctly", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new AppError(ErrorCode.NETWORK_ERROR, "Fail 1"))
      .mockRejectedValueOnce(new AppError(ErrorCode.NETWORK_ERROR, "Fail 2"))
      .mockResolvedValue("success");
    
    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1 });
    
    expect(result).toBe("success");
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe("Fallback Config", () => {
  it("should have correct defaults", () => {
    expect(DEFAULT_FALLBACK_CONFIG.mode).toBe("auto");
    expect(DEFAULT_FALLBACK_CONFIG.priority).toEqual(["nvidia", "openrouter", "groq", "together"]);
    expect(DEFAULT_FALLBACK_CONFIG.maxRetriesPerProvider).toBe(1);
  });
});