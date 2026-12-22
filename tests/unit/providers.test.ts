import { describe, it, expect } from "vitest";
import { FREE_PROVIDERS } from "@shared/config.js";
import { AppError, ErrorCode, DEFAULT_FALLBACK_CONFIG } from "@shared/errors.js";

describe("Provider Resilience", () => {
  describe("FREE_PROVIDERS", () => {
    it("should have all providers with required fields", () => {
      for (const [id, info] of Object.entries(FREE_PROVIDERS)) {
        expect(info.id).toBe(id);
        expect(info.label).toBeTruthy();
        expect(info.format).toMatch(/^(openai|anthropic|ollama)$/);
        expect(info.defaultModel).toBeTruthy();
        expect(Array.isArray(info.models)).toBe(true);
        expect(info.models.length).toBeGreaterThan(0);
        expect(info.models).toContain(info.defaultModel);
      }
    });

    it("should have correct formats", () => {
      expect(FREE_PROVIDERS.nvidia.format).toBe("openai");
      expect(FREE_PROVIDERS.anthropic.format).toBe("anthropic");
      expect(FREE_PROVIDERS.ollama.format).toBe("ollama");
    });

    it("should have models for each provider", () => {
      for (const info of Object.values(FREE_PROVIDERS)) {
        expect(info.models.length).toBeGreaterThan(0);
      }
    });
  });

  describe("Fallback Config", () => {
    it("should have correct defaults", () => {
      expect(DEFAULT_FALLBACK_CONFIG.mode).toBe("auto");
      expect(DEFAULT_FALLBACK_CONFIG.priority).toEqual(["nvidia", "openrouter", "groq", "together"]);
      expect(DEFAULT_FALLBACK_CONFIG.maxRetriesPerProvider).toBe(1);
    });
  });

  describe("Error Codes", () => {
    it("should have provider-related error codes", () => {
      expect(ErrorCode.PROVIDER_UNAVAILABLE).toBe("PROVIDER_UNAVAILABLE");
      expect(ErrorCode.MODEL_UNAVAILABLE).toBe("MODEL_UNAVAILABLE");
      expect(ErrorCode.RATE_LIMITED).toBe("RATE_LIMITED");
      expect(ErrorCode.QUOTA_EXCEEDED).toBe("QUOTA_EXCEEDED");
      expect(ErrorCode.AUTH_FAILED).toBe("AUTH_FAILED");
      expect(ErrorCode.INVALID_API_KEY).toBe("INVALID_API_KEY");
    });

    it("should have network-related error codes", () => {
      expect(ErrorCode.NETWORK_ERROR).toBe("NETWORK_ERROR");
      expect(ErrorCode.CONNECTION_TIMEOUT).toBe("CONNECTION_TIMEOUT");
      expect(ErrorCode.CONNECTION_REFUSED).toBe("CONNECTION_REFUSED");
    });

    it("should have tool/MCP error codes", () => {
      expect(ErrorCode.TOOL_EXECUTION_FAILED).toBe("TOOL_EXECUTION_FAILED");
      expect(ErrorCode.TOOL_TIMEOUT).toBe("TOOL_TIMEOUT");
      expect(ErrorCode.TOOL_NOT_FOUND).toBe("TOOL_NOT_FOUND");
      expect(ErrorCode.MCP_SERVER_ERROR).toBe("MCP_SERVER_ERROR");
      expect(ErrorCode.MCP_CONNECTION_FAILED).toBe("MCP_CONNECTION_FAILED");
    });

    it("should have cloud error codes", () => {
      expect(ErrorCode.CLOUD_NOT_CONFIGURED).toBe("CLOUD_NOT_CONFIGURED");
      expect(ErrorCode.CLOUD_NOT_SIGNED_IN).toBe("CLOUD_NOT_SIGNED_IN");
      expect(ErrorCode.CLOUD_SYNC_FAILED).toBe("CLOUD_SYNC_FAILED");
      expect(ErrorCode.CLOUD_CONFLICT).toBe("CLOUD_CONFLICT");
      expect(ErrorCode.OFFLINE_QUEUE_FULL).toBe("OFFLINE_QUEUE_FULL");
    });
  });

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

    it("should handle Response objects in fromUnknown", () => {
      const response = new Response(null, { status: 429, statusText: "Too Many Requests" });
      const result = AppError.fromUnknown(response, ErrorCode.UNKNOWN_ERROR, "test-provider");
      expect(result.code).toBe(ErrorCode.RATE_LIMITED);
      expect(result.provider).toBe("test-provider");
      expect(result.statusCode).toBe(429);
    });

    it("should handle fetch errors", () => {
      const original = new TypeError("Failed to fetch");
      const result = AppError.fromUnknown(original);
      expect(result.code).toBe(ErrorCode.NETWORK_ERROR);
    });

    it("should handle timeout errors", () => {
      const original = new DOMException("Aborted", "AbortError");
      const result = AppError.fromUnknown(original);
      expect(result.code).toBe(ErrorCode.CONNECTION_TIMEOUT);
    });

    it("should handle string errors", () => {
      const result = AppError.fromUnknown("String error");
      expect(result.code).toBe(ErrorCode.UNKNOWN_ERROR);
      expect(result.message).toBe("String error");
    });
  });
});