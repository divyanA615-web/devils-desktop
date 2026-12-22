import { describe, it, expect, vi } from "vitest";
import Fuse from "fuse.js";

describe("Conversation Search", () => {
  const mockConversations = [
    { id: "1", title: "Project Planning Meeting", updated_at: "2024-01-15T10:00:00Z" },
    { id: "2", title: "Code Review Session", updated_at: "2024-01-14T15:30:00Z" },
    { id: "3", title: "API Documentation", updated_at: "2024-01-13T09:00:00Z" },
    { id: "4", title: "Bug Fixing Sprint", updated_at: "2024-01-12T14:00:00Z" },
    { id: "5", title: "Team Standup Notes", updated_at: "2024-01-11T10:00:00Z" },
  ];

  describe("Fuse.js Local Search", () => {
    it("should find exact matches", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("Code Review");
      expect(results.length).toBe(1);
      expect(results[0].item.title).toBe("Code Review Session");
    });

    it("should find partial matches", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("Review");
      expect(results.length).toBe(1);
      expect(results[0].item.title).toBe("Code Review Session");
    });

    it("should find fuzzy matches", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("Cod Revw"); // typo
      expect(results.length).toBe(1);
      expect(results[0].item.title).toBe("Code Review Session");
    });

    it("should return empty for no matches", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("xyz123");
      expect(results.length).toBe(0);
    });

    it("should rank results by score", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("Project");
      expect(results.length).toBe(1);
      expect(results[0].score).toBeLessThan(0.5); // High relevance = low score
    });

    it("should handle case insensitivity", () => {
      const fuse = new Fuse(mockConversations, {
        keys: ["title"],
        threshold: 0.4,
        includeScore: true,
      });
      
      const results = fuse.search("project");
      expect(results.length).toBe(1);
      expect(results[0].item.title).toBe("Project Planning Meeting");
    });
  });

  describe("Search Result Rendering", () => {
    it("should highlight matches in text", () => {
      const text = "Project Planning Meeting";
      const query = "Plan";
      
      const queryLower = query.toLowerCase();
      const textLower = text.toLowerCase();
      const index = textLower.indexOf(queryLower);
      
      expect(index).toBe(8); // "Plan" starts at index 8
      
      // Test snippet extraction
      const snippetStart = Math.max(0, index - 10);
      const snippetEnd = Math.min(text.length, index + query.length + 10);
      const snippet = text.slice(snippetStart, snippetEnd);
      
      expect(snippet).toContain("Planning");
    });
  });
});