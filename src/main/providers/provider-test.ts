import { FREE_PROVIDERS } from "../../shared/config.js";
import { getConfig } from "../config.js";
import { AppError, ErrorCode } from "../../shared/errors.js";

export async function testProvider(params: { provider: string; apiKey: string; baseUrl: string; model: string }): Promise<{ ok: boolean; detail: string }> {
  const config = getConfig();
  const info = FREE_PROVIDERS[params.provider];
  if (!info) return { ok: false, detail: "Unknown provider: " + params.provider };
  try {
    let url: string;
    const headers: Record<string, string> = { accept: "application/json" };
    if (info.format === "anthropic") {
      url = params.baseUrl.replace(/\/+$/, "") + "/v1/models";
      headers["x-api-key"] = params.apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (info.format === "ollama") {
      url = params.baseUrl.replace(/\/+$/, "") + "/api/tags";
    } else {
      url = params.baseUrl.replace(/\/+$/, "") + "/models";
      if (params.apiKey) headers["authorization"] = "Bearer " + params.apiKey;
    }
    const res = await fetch(url, { method: "GET", headers });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      return { ok: false, detail: "HTTP " + res.status + (data ? " — " + JSON.stringify(data).slice(0, 300) : "") };
    }
    let count = null;
    let modelKnown = null;
    const list = data && typeof data === "object" && "data" in data && Array.isArray((data as { data: unknown[] }).data)
      ? (data as { data: unknown[] }).data
      : data && typeof data === "object" && "models" in data && Array.isArray((data as { models: unknown[] }).models)
        ? (data as { models: unknown[] }).models
        : Array.isArray(data)
          ? data
          : null;
    if (list) {
      count = list.length;
      if (params.model && list.some((x) => x && typeof x === "object" && ("id" in x || "name" in x) && ((x as { id?: string; name?: string }).id === params.model || (x as { id?: string; name?: string }).name === params.model))) {
        modelKnown = true;
      } else if (params.model) {
        modelKnown = false;
      }
    }
    const detail =
      "HTTP " + res.status +
      (count !== null ? " — " + count + " models available" : "") +
      (modelKnown === true ? " — model \"" + params.model + "\" found in catalog" : modelKnown === false ? " — model \"" + params.model + "\" NOT in catalog (you can still try it)" : "");
    return { ok: true, detail };
  } catch (e) {
    return { ok: false, detail: String(e && (e as Error).message) };
  }
}