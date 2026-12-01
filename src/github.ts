import type { Env, PricesSnapshot } from "./types";

const API_BASE = "https://api.github.com";
const DEFAULT_REPO = "aliaslany/Price_radar";

function getRepo(env: Env): string {
  return env.GITHUB_REPO?.trim() || DEFAULT_REPO;
}

function ghHeaders(env: Env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "price-radar-worker",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function getFile(env: Env, path: string) {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN تنظیم نشده است");
  const repo = getRepo(env);
  const res = await fetch(`${API_BASE}/repos/${repo}/contents/${path}`, { headers: ghHeaders(env) });
  if (!res.ok) throw new Error(`GitHub getFile ${path} failed: ${res.status}`);
  const data = await res.json<{ content: string; sha: string }>();
  return { content: decodeBase64Utf8(data.content), sha: data.sha };
}

async function putFile(env: Env, path: string, content: string, sha: string, message: string) {
  const repo = getRepo(env);
  const res = await fetch(`${API_BASE}/repos/${repo}/contents/${path}`, {
    method: "PUT",
    headers: ghHeaders(env),
    body: JSON.stringify({ message, content: encodeBase64Utf8(content), sha }),
  });
  if (!res.ok) throw new Error(`GitHub putFile ${path} failed: ${res.status}`);
}

export async function addUrlToWatchlist(env: Env, id: string, url: string, title: string): Promise<boolean> {
  const { content, sha } = await getFile(env, "watchlist.json");
  const list: { id: string; url: string; title: string }[] = JSON.parse(content);
  if (list.some((p) => p.id === id)) return false;
  list.push({ id, url, title });
  await putFile(env, "watchlist.json", JSON.stringify(list, null, 2), sha, `add product ${id}`);
  return true;
}

export async function triggerScrapeWorkflow(env: Env): Promise<boolean> {
  if (!env.GITHUB_TOKEN) return false;
  const repo = getRepo(env);
  const res = await fetch(`${API_BASE}/repos/${repo}/actions/workflows/scrape.yml/dispatches`, {
    method: "POST",
    headers: ghHeaders(env),
    body: JSON.stringify({ ref: "main" }),
  });
  if (!res.ok) {
    console.log("workflow dispatch failed:", res.status, await res.text());
    return false;
  }
  return true;
}

export async function fetchLatestPrices(env: Env): Promise<PricesSnapshot> {
  const repo = getRepo(env);
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/main/prices.json`, {
    cf: { cacheTtl: 0 } as RequestInitCfProperties,
  });
  if (!res.ok) throw new Error(`fetch prices.json failed: ${res.status}`);
  return res.json<PricesSnapshot>();
}
