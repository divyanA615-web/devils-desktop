import { describe, it, expect } from "vitest";
import { 
  validateApiKey, 
  validateBaseUrl, 
  validateSupabaseUrl, 
  validateSupabaseAnonKey,
  validateSettings,
  API_KEY_PATTERNS 
} from "@shared/validation.js";

describe("Validation Functions", () => {
  describe("validateApiKey", () => {
    it("should validate NVIDIA API keys", () => {
      expect(validateApiKey("nvidia", "nvapi-abc123")).toEqual({ valid: true });
      expect(validateApiKey("nvidia", "invalid")).toEqual({ 
        valid: false, 
        message: expect.stringContaining("Invalid nvidia API key format") 
      });
    });

    it("should validate OpenAI API keys", () => {
      expect(validateApiKey("openai", "sk-abc123")).toEqual({ valid: true });
      expect(validateApiKey("openai", "invalid")).toEqual({ 
        valid: false, 
        message: expect.stringContaining("Invalid openai API key format") 
      });
    });

    it("should validate Anthropic API keys", () => {
      expect(validateApiKey("anthropic", "sk-ant-abc123")).toEqual({ valid: true });
      expect(validateApiKey("anthropic", "sk-abc123")).toEqual({ 
        valid: false,
        message: expect.stringContaining("Invalid anthropic API key format") 
      });
    });

    it("should validate Groq API keys", () => {
      expect(validateApiKey("groq", "gsk_abc123")).toEqual({ valid: true });
      expect(validateApiKey("groq", "sk-abc")).toEqual({ 
        valid: false,
        message: expect.stringContaining("Invalid groq API key format") 
      });
    });

    it("should allow any key for unknown providers", () => {
      expect(validateApiKey("unknown", "anything")).toEqual({ valid: true });
    });

    it("should reject empty keys", () => {
      expect(validateApiKey("openai", "")).toEqual({ 
        valid: false, 
        message: "API key is required" 
      });
    });
  });

  describe("validateBaseUrl", () => {
    it("should accept valid HTTPS URLs", () => {
      expect(validateBaseUrl("https://api.example.com/v1")).toEqual({ valid: true });
      expect(validateBaseUrl("https://api.openai.com")).toEqual({ valid: true });
    });

    it("should accept valid HTTP URLs", () => {
      expect(validateBaseUrl("http://localhost:11434")).toEqual({ valid: true });
    });

    it("should reject invalid URLs", () => {
      expect(validateBaseUrl("not-a-url")).toEqual({ 
        valid: false, 
        message: "Invalid URL format" 
      });
    });

    it("should reject non-HTTP protocols", () => {
      expect(validateBaseUrl("ftp://example.com")).toEqual({ 
        valid: false, 
        message: "URL must use http:// or https://" 
      });
    });

    it("should reject empty URLs", () => {
      expect(validateBaseUrl("")).toEqual({ 
        valid: false, 
        message: "Base URL is required" 
      });
    });
  });

  describe("validateSupabaseUrl", () => {
    it("should accept valid Supabase URLs", () => {
      expect(validateSupabaseUrl("https://abc123.supabase.co")).toEqual({ valid: true });
      expect(validateSupabaseUrl("https://my-project.supabase.co")).toEqual({ valid: true });
    });

    it("should reject non-Supabase URLs", () => {
      expect(validateSupabaseUrl("https://api.example.com")).toEqual({ 
        valid: false, 
        message: "Supabase URL must end with .supabase.co" 
      });
    });

    it("should reject invalid URLs", () => {
      expect(validateSupabaseUrl("not-a-url")).toEqual({ 
        valid: false,
        message: "Invalid URL format"
      });
    });
  });

  describe("validateSupabaseAnonKey", () => {
    it("should accept valid JWT format", () => {
      // Create a mock JWT with base64url encoding (what Supabase uses)
      const toBase64Url = (str: string) => btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const header = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
      const payload = toBase64Url(JSON.stringify({ sub: "test" }));
      const signature = toBase64Url("signature");
      const jwt = `${header}.${payload}.${signature}`;
      
      expect(validateSupabaseAnonKey(jwt)).toEqual({ valid: true });
    });

    it("should reject invalid JWT format (wrong number of parts)", () => {
      expect(validateSupabaseAnonKey("not.a.jwt.too.many")).toEqual({ 
        valid: false, 
        message: "Anon key must be a valid JWT (3 parts separated by .)" 
      });
    });

    it("should reject keys with invalid base64", () => {
      expect(validateSupabaseAnonKey("invalid!!!part.payload.signature")).toEqual({ 
        valid: false, 
        message: "Anon key contains invalid base64 encoding" 
      });
    });

    it("should reject valid 3-part but invalid base64", () => {
      expect(validateSupabaseAnonKey("not.a.jwt")).toEqual({ 
        valid: false, 
        message: "Anon key contains invalid base64 encoding" 
      });
    });

    it("should reject empty keys", () => {
      expect(validateSupabaseAnonKey("")).toEqual({ 
        valid: false, 
        message: "Anon key is required" 
      });
    });
  });

  describe("validateSettings", () => {
    it("should validate complete settings", () => {
      const settings = {
        provider: "openai",
        providers: {
          openai: { apiKey: "sk-test123", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" }
        },
        supabase: { url: "https://test.supabase.co", anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c" },
        mcpServers: {
          filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] }
        }
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(true);
      expect(Object.keys(result.errors)).toHaveLength(0);
    });

    it("should catch invalid API keys", () => {
      const settings = {
        provider: "openai",
        providers: {
          openai: { apiKey: "invalid", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" }
        },
        supabase: { url: "", anonKey: "" },
        mcpServers: {}
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(false);
      expect(result.errors["provider.apiKey"]).toBeDefined();
    });

    it("should catch invalid base URLs", () => {
      const settings = {
        provider: "openai",
        providers: {
          openai: { apiKey: "sk-test", model: "gpt-4o", baseUrl: "not-a-url" }
        },
        supabase: { url: "", anonKey: "" },
        mcpServers: {}
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(false);
      expect(result.errors["provider.baseUrl"]).toBeDefined();
    });

    it("should catch invalid Supabase URLs", () => {
      const settings = {
        provider: "openai",
        providers: { openai: { apiKey: "sk-test", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" } },
        supabase: { url: "https://api.example.com", anonKey: "valid-jwt" },
        mcpServers: {}
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(false);
      expect(result.errors["supabase.url"]).toBeDefined();
    });

    it("should catch invalid MCP server configs", () => {
      const settings = {
        provider: "openai",
        providers: { openai: { apiKey: "sk-test", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" } },
        supabase: { url: "", anonKey: "" },
        mcpServers: {
          badserver: { args: ["test"] } // missing command
        }
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(false);
      expect(result.errors["mcpServers.badserver.command"]).toBeDefined();
    });

    it("should warn about invalid args array", () => {
      const settings = {
        provider: "openai",
        providers: { openai: { apiKey: "sk-test", model: "gpt-4o", baseUrl: "https://api.openai.com/v1" } },
        supabase: { url: "", anonKey: "" },
        mcpServers: {
          server: { command: "npx", args: "not-an-array" }
        }
      };
      
      const result = validateSettings(settings);
      expect(result.valid).toBe(true); // warnings don't invalidate
      expect(result.warnings["mcpServers.server.args"]).toBeDefined();
    });
  });

  describe("API_KEY_PATTERNS", () => {
    it("should have patterns for all known providers", () => {
      const expectedProviders = ["nvidia", "openai", "anthropic", "openrouter", "groq", "together", "ollama"];
      for (const provider of expectedProviders) {
        expect(API_KEY_PATTERNS[provider]).toBeDefined();
        expect(API_KEY_PATTERNS[provider].pattern).toBeInstanceOf(RegExp);
        expect(API_KEY_PATTERNS[provider].prefix).toBeDefined();
        expect(API_KEY_PATTERNS[provider].example).toBeDefined();
      }
    });
  });
});