import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AppError, ErrorCode, withRetry } from "@shared/errors.js";

describe("Supabase Module", () => {
  describe("Error Codes", () => {
    it("should have cloud-specific error codes", () => {
      expect(ErrorCode.CLOUD_NOT_CONFIGURED).toBe("CLOUD_NOT_CONFIGURED");
      expect(ErrorCode.CLOUD_NOT_SIGNED_IN).toBe("CLOUD_NOT_SIGNED_IN");
      expect(ErrorCode.CLOUD_SYNC_FAILED).toBe("CLOUD_SYNC_FAILED");
      expect(ErrorCode.CLOUD_CONFLICT).toBe("CLOUD_CONFLICT");
      expect(ErrorCode.OFFLINE_QUEUE_FULL).toBe("OFFLINE_QUEUE_FULL");
    });
  });

  describe("AppError for Supabase", () => {
    it("should create CLOUD_NOT_CONFIGURED", () => {
      const error = new AppError(ErrorCode.CLOUD_NOT_CONFIGURED, "Supabase not configured");
      expect(error.code).toBe(ErrorCode.CLOUD_NOT_CONFIGURED);
      expect(error.retryable).toBe(false);
    });

    it("should create CLOUD_NOT_SIGNED_IN", () => {
      const error = new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in", { retryable: false });
      expect(error.code).toBe(ErrorCode.CLOUD_NOT_SIGNED_IN);
      expect(error.retryable).toBe(false);
    });

    it("should create CLOUD_SYNC_FAILED", () => {
      const error = new AppError(ErrorCode.CLOUD_SYNC_FAILED, "Sync failed", {
        provider: "supabase",
        retryable: true,
      });
      expect(error.code).toBe(ErrorCode.CLOUD_SYNC_FAILED);
      expect(error.retryable).toBe(true);
      expect(error.provider).toBe("supabase");
    });
  });

  describe("withSupabaseRetry (conceptual)", () => {
    it("should retry on network errors", async () => {
      const fn = vi.fn()
        .mockRejectedValueOnce(new AppError(ErrorCode.NETWORK_ERROR, "Network error"))
        .mockResolvedValue({ data: "success" });
      
      const result = await withRetry(fn, {
        maxRetries: 2,
        baseDelayMs: 10,
        retryableCodes: [ErrorCode.NETWORK_ERROR, ErrorCode.CLOUD_SYNC_FAILED],
      });
      
      expect(result).toEqual({ data: "success" });
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("should not retry on CLOUD_NOT_CONFIGURED", async () => {
      const fn = vi.fn().mockRejectedValue(new AppError(ErrorCode.CLOUD_NOT_CONFIGURED, "Not configured"));
      
      await expect(
        withRetry(fn, {
          maxRetries: 2,
          baseDelayMs: 10,
          retryableCodes: [ErrorCode.NETWORK_ERROR, ErrorCode.CLOUD_SYNC_FAILED],
        })
      ).rejects.toThrow(AppError);
      
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });
});