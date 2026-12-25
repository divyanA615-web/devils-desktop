import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { AppConfig } from "../shared/config.js";
import { getConfig } from "./config.js";
import { FREE_PROVIDERS } from "../shared/config.js";
import { AppError, ErrorCode } from "../shared/errors.js";

// Document processing types
export interface Document {
  id: string;
  userId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  status: "processing" | "ready" | "error";
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentChunk {
  id: number;
  documentId: string;
  userId: string;
  chunkIndex: number;
  content: string;
  embedding: number[] | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProcessedDocument {
  document: Document;
  chunks: Array<{
    index: number;
    content: string;
    metadata: Record<string, unknown>;
  }>;
}

// Supported MIME types
export const SUPPORTED_MIME_TYPES = {
  "application/pdf": { ext: ".pdf", processor: "pdf" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: ".docx", processor: "docx" },
  "text/csv": { ext: ".csv", processor: "csv" },
  "text/markdown": { ext: ".md", processor: "markdown" },
  "text/plain": { ext: ".txt", processor: "text" },
  "application/json": { ext: ".json", processor: "json" },
} as const;

export type SupportedMimeType = keyof typeof SUPPORTED_MIME_TYPES;

function isSupportedMimeType(mime: string): mime is SupportedMimeType {
  return mime in SUPPORTED_MIME_TYPES;
}

// Get Supabase client
function getSupabaseClient(): SupabaseClient | null {
  const config = getConfig();
  const url = config.supabase?.url || "";
  const key = config.supabase?.anonKey || "";
  if (!url || !key) return null;
  return createClient(url, key);
}

// Initialize documents table
export async function initDocumentsTable(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  try {
    // Create documents table
    await client.rpc("create_documents_table_if_not_exists");
  } catch {
    // Table might not exist, try direct SQL via RPC or just continue
    console.log("Documents table initialization skipped (run migration manually)");
  }
}

// Store document record
export async function createDocumentRecord(
  userId: string,
  name: string,
  mimeType: string,
  sizeBytes: number
): Promise<Document> {
  const client = getSupabaseClient();
  if (!client) throw new AppError(ErrorCode.CLOUD_NOT_CONFIGURED, "Supabase not configured");

  const { data, error } = await client
    .from("documents")
    .insert({
      user_id: userId,
      name,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      status: "processing",
    })
    .select()
    .single();

  if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
  return data;
}

// Update document status
export async function updateDocumentStatus(
  documentId: string,
  status: Document["status"],
  errorMessage?: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  const updates: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
  if (errorMessage) updates.error_message = errorMessage;

  const { error } = await client.from("documents").update(updates).eq("id", documentId);
  if (error) console.error("Failed to update document status:", error);
}

// Store chunks with embeddings
export async function storeChunks(
  documentId: string,
  userId: string,
  chunks: Array<{ index: number; content: string; metadata: Record<string, unknown> }>,
  embeddings: number[][]
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  const records = chunks.map((chunk, i) => ({
    document_id: documentId,
    user_id: userId,
    chunk_index: chunk.index,
    content: chunk.content,
    embedding: embeddings[i] || null,
    metadata: chunk.metadata,
  }));

  const { error } = await client.from("document_chunks").insert(records);
  if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
}

// Get document by ID
export async function getDocument(documentId: string): Promise<Document | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  const { data, error } = await client
    .from("documents")
    .select("*")
    .eq("id", documentId)
    .single();

  if (error) return null;
  return data;
}

// List user documents
export async function listDocuments(userId: string): Promise<Document[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  const { data, error } = await client
    .from("documents")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) return [];
  return data || [];
}

// Delete document and chunks
export async function deleteDocument(documentId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  await client.from("document_chunks").delete().eq("document_id", documentId);
  await client.from("documents").delete().eq("id", documentId);
}

// Text chunking strategies
export interface ChunkingOptions {
  strategy: "semantic" | "fixed";
  maxTokens: number;
  overlapTokens: number;
}

export const DEFAULT_CHUNKING_OPTIONS: ChunkingOptions = {
  strategy: "semantic",
  maxTokens: 1000,
  overlapTokens: 200,
};

// Simple token estimation (rough: 1 token ≈ 4 chars)
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function splitByTokens(text: string, maxTokens: number, overlapTokens: number): string[] {
  const tokens = text.split(/\s+/);
  const chunks: string[] = [];
  let start = 0;

  while (start < tokens.length) {
    const end = Math.min(start + maxTokens, tokens.length);
    chunks.push(tokens.slice(start, end).join(" "));
    start += maxTokens - overlapTokens;
  }

  return chunks;
}

function splitBySemantic(text: string, maxTokens: number, overlapTokens: number): string[] {
  // Split by headers first (markdown)
  const headerRegex = /^(#{1,6}\s+.+)$/gm;
  const sections: Array<{ header: string; content: string }> = [];
  
  let lastIndex = 0;
  let match;
  while ((match = headerRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      sections.push({ header: "", content: text.slice(lastIndex, match.index).trim() });
    }
    lastIndex = match.index + match[0].length;
  }
  
  if (lastIndex < text.length) {
    sections.push({ header: "", content: text.slice(lastIndex).trim() });
  }

  // If no headers found, fall back to paragraph splitting
  if (sections.length <= 1) {
    const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim().length > 0);
    return splitByTokens(paragraphs.join("\n\n"), maxTokens, overlapTokens);
  }

  // Process sections with headers
  const chunks: string[] = [];
  let currentChunk = "";
  
  for (const section of sections) {
    const sectionText = section.header ? `${section.header}\n${section.content}` : section.content;
    const estimatedTokens = estimateTokens(currentChunk + "\n\n" + sectionText);
    
    if (estimatedTokens > maxTokens && currentChunk) {
      chunks.push(currentChunk.trim());
      // Start new chunk with overlap from previous
      const words = currentChunk.split(/\s+/);
      const overlapWords = words.slice(-Math.ceil(overlapTokens / 1.33)); // rough token to word conversion
      currentChunk = overlapWords.join(" ") + "\n\n" + sectionText;
    } else {
      currentChunk += (currentChunk ? "\n\n" : "") + sectionText;
    }
  }
  
  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }
  
  return chunks;
}

export function chunkText(text: string, options: ChunkingOptions = DEFAULT_CHUNKING_OPTIONS): string[] {
  if (options.strategy === "semantic") {
    return splitBySemantic(text, options.maxTokens, options.overlapTokens);
  }
  return splitByTokens(text, options.maxTokens, options.overlapTokens);
}

// File processors
async function processPdf(filePath: string): Promise<string> {
  // Dynamic import to avoid bundling issues
  const pdfParse = await import("pdf-parse").catch(() => null);
  if (!pdfParse || typeof pdfParse.PDFParse !== "function") {
    throw new AppError(ErrorCode.INVALID_REQUEST, "PDF processing not available (pdf-parse not installed)");
  }

  const buffer = fs.readFileSync(filePath);
  const parser = new pdfParse.PDFParse({ data: new Uint8Array(buffer) });
  try {
    const data = await parser.getText();
    return data.text;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function processDocx(filePath: string): Promise<string> {
  const mammoth = await import("mammoth").catch(() => null);
  if (!mammoth) {
    throw new AppError(ErrorCode.INVALID_REQUEST, "DOCX processing not available (mammoth not installed)");
  }
  
  const buffer = fs.readFileSync(filePath);
  const result = await mammoth.default.extractRawText({ buffer });
  return result.value;
}

async function processCsv(filePath: string): Promise<string> {
  const csvParse = await import("csv-parse/sync").catch(() => null);
  if (!csvParse) {
    throw new AppError(ErrorCode.INVALID_REQUEST, "CSV processing not available (csv-parse not installed)");
  }
  
  const content = fs.readFileSync(filePath, "utf-8");
  const records = csvParse.parse(content, { columns: true, skip_empty_lines: true }) as Array<Record<string, unknown>>;

  // Convert to readable text format
  return records.map((row, i) =>
    `Row ${i + 1}: ${Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(", ")}`
  ).join("\n");
}

async function processMarkdown(filePath: string): Promise<string> {
  return fs.readFileSync(filePath, "utf-8");
}

async function processText(filePath: string): Promise<string> {
  return fs.readFileSync(filePath, "utf-8");
}

async function processJson(filePath: string): Promise<string> {
  const content = fs.readFileSync(filePath, "utf-8");
  try {
    const parsed = JSON.parse(content);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return content;
  }
}

// Main document processing function
export async function processDocument(
  filePath: string,
  mimeType: string,
  options: ChunkingOptions = DEFAULT_CHUNKING_OPTIONS
): Promise<ProcessedDocument> {
  if (!isSupportedMimeType(mimeType)) {
    throw new AppError(ErrorCode.INVALID_REQUEST, `Unsupported file type: ${mimeType}`);
  }

  const processor = SUPPORTED_MIME_TYPES[mimeType].processor;
  let text: string;

  switch (processor) {
    case "pdf":
      text = await processPdf(filePath);
      break;
    case "docx":
      text = await processDocx(filePath);
      break;
    case "csv":
      text = await processCsv(filePath);
      break;
    case "markdown":
      text = await processMarkdown(filePath);
      break;
    case "text":
      text = await processText(filePath);
      break;
    case "json":
      text = await processJson(filePath);
      break;
    default:
      throw new AppError(ErrorCode.INVALID_REQUEST, `No processor for ${processor}`);
  }

  if (!text.trim()) {
    throw new AppError(ErrorCode.INVALID_REQUEST, "Document contains no extractable text");
  }

  const chunks = chunkText(text, options);
  const chunkObjects = chunks.map((content, index) => ({
    index,
    content,
    metadata: { source: "document", chunkIndex: index },
  }));

  return {
    document: {
      id: "", // Will be set by caller
      userId: "",
      name: path.basename(filePath),
      mimeType,
      sizeBytes: fs.statSync(filePath).size,
      status: "ready",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    chunks: chunkObjects,
  };
}

// Embedding generation
export interface EmbeddingProvider {
  name: string;
  generate(texts: string[]): Promise<number[][]>;
  dimensions: number;
}

// Ollama local embeddings
export async function generateOllamaEmbeddings(
  texts: string[],
  baseUrl: string = "http://localhost:11434",
  model: string = "nomic-embed-text"
): Promise<number[][]> {
  const response = await fetch(`${baseUrl}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt: texts }),
  });

  if (!response.ok) {
    throw new AppError(ErrorCode.PROVIDER_UNAVAILABLE, `Ollama embedding failed: ${response.statusText}`);
  }

  const data = (await response.json()) as { embeddings?: number[][] };
  return data.embeddings || texts.map(() => []); // Ollama returns { embeddings: [[...]] } for batch
}

// NVIDIA/OpenAI-compatible embeddings
export async function generateOpenAIEmbeddings(
  texts: string[],
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<number[][]> {
  const response = await fetch(`${baseUrl}/embeddings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, input: texts }),
  });

  if (!response.ok) {
    const err = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new AppError(ErrorCode.PROVIDER_UNAVAILABLE, `Embedding API error: ${err.error?.message || response.statusText}`);
  }

  const data = (await response.json()) as { data?: Array<{ embedding: number[] }> };
  return data.data?.map((d) => d.embedding) || [];
}

// Get embedding provider from config
export function getEmbeddingProvider(): EmbeddingProvider | null {
  const config = getConfig();
  const provider = config.providers?.[config.provider];
  if (!provider) return null;

  const info = FREE_PROVIDERS[config.provider];
  if (!info) return null;

  if (info.format === "ollama") {
    return {
      name: "ollama",
      dimensions: 768, // nomic-embed-text
      generate: (texts) => generateOllamaEmbeddings(texts, provider.baseUrl || info.baseUrl, "nomic-embed-text"),
    };
  }

  if (provider.apiKey && info.format === "openai") {
    const embeddingDefaults: Record<string, string> = {
      openai: "text-embedding-3-small",
      nvidia: "nvidia/nv-embedqa-e5-v5",
      openrouter: "openai/text-embedding-3-small",
      together: "togethercomputer/m2-bert-80M-8k-retrieval",
    };
    const configuredModel = provider.model || "";
    const model = /embed/i.test(configuredModel)
      ? configuredModel
      : embeddingDefaults[config.provider] || configuredModel || info.defaultModel;
    return {
      name: "openai-compatible",
      dimensions: 1536, // text-embedding-3-small default
      generate: (texts) => generateOpenAIEmbeddings(texts, provider.apiKey, provider.baseUrl || info.baseUrl, model),
    };
  }

  return null;
}

// Vector similarity search
export interface SearchResult {
  chunk: DocumentChunk;
  similarity: number;
}

export async function searchSimilarChunks(
  userId: string,
  queryEmbedding: number[],
  limit: number = 5,
  threshold: number = 0.7
): Promise<SearchResult[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  // Use raw SQL for vector similarity search
  const { data, error } = await client.rpc("search_document_chunks", {
    query_embedding: queryEmbedding,
    match_threshold: threshold,
    match_count: limit,
    user_id_param: userId,
  });

  if (error) {
    console.error("Vector search error:", error);
    return [];
  }

  return (data || []).map((row: any) => ({
    chunk: row,
    similarity: row.similarity,
  }));
}

// Full document processing pipeline
export async function processAndStoreDocument(
  userId: string,
  filePath: string,
  mimeType: string,
  options: ChunkingOptions = DEFAULT_CHUNKING_OPTIONS
): Promise<Document> {
  // Create document record
  const stats = fs.statSync(filePath);
  const document = await createDocumentRecord(userId, path.basename(filePath), mimeType, stats.size);

  try {
    // Process document
    const processed = await processDocument(filePath, mimeType, options);
    
    // Generate embeddings
    const embeddingProvider = getEmbeddingProvider();
    let embeddings: number[][] = [];
    
    if (embeddingProvider && processed.chunks.length > 0) {
      const texts = processed.chunks.map(c => c.content);
      embeddings = await embeddingProvider.generate(texts);
    }

    // Store chunks
    await storeChunks(document.id, userId, processed.chunks, embeddings);

    // Update document status
    await updateDocumentStatus(document.id, "ready");

    return { ...document, status: "ready" };
  } catch (error) {
    await updateDocumentStatus(document.id, "error", String(error));
    throw error;
  }
}