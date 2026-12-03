import { validateVector } from "./knowledge.ts";
import { TOP_K } from "./limits.ts";
import type { Chunk, KnowledgeBundle } from "./types.ts";

export interface ChunkHit extends Chunk {
  score: number;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length || left.length === 0) return Number.NaN;
  let dot = 0;
  let leftSquare = 0;
  let rightSquare = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index];
    const b = right[index];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NaN;
    dot += a * b;
    leftSquare += a * a;
    rightSquare += b * b;
  }
  if (leftSquare === 0 || rightSquare === 0) return Number.NaN;
  return dot / (Math.sqrt(leftSquare) * Math.sqrt(rightSquare));
}

export function findChunksByQuery(bundle: KnowledgeBundle, vector: number[], limit: number): ChunkHit[] {
  const vectorError = validateVector(vector, bundle.manifest.embedding.dimensions);
  if (vectorError) throw new Error(vectorError);
  const hits: ChunkHit[] = [];
  for (const chunk of bundle.chunks) {
    const score = cosineSimilarity(vector, chunk.vector);
    if (!Number.isFinite(score)) continue;
    hits.push({ ...chunk, score });
  }
  hits.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  return hits.slice(0, Math.max(0, limit));
}

export interface DiversifyOptions {
  /** 同一文档最多保留的切片数，默认 2 */
  maxPerDocument?: number;
  /** 最终返回的切片数，默认 TOP_K */
  finalLimit?: number;
}

/** 在已按分数排好序的命命中做 per-document 去重，避免一篇长文章占满所有证据槽。 */
export function diversifyChunks(hits: ChunkHit[], options: DiversifyOptions = {}): ChunkHit[] {
  const maxPerDocument = options.maxPerDocument ?? 2;
  const finalLimit = options.finalLimit ?? TOP_K;
  const result: ChunkHit[] = [];
  const counts = new Map<string, number>();
  for (const hit of hits) {
    const count = counts.get(hit.documentId) ?? 0;
    if (count >= maxPerDocument) continue;
    counts.set(hit.documentId, count + 1);
    result.push(hit);
    if (result.length >= finalLimit) break;
  }
  return result;
}

/** 把关于页自我介绍切片加入证据。用于经历、年限、性格等个人问题。 */
export function ensureAboutIntro(evidence: ChunkHit[], bundle: KnowledgeBundle): ChunkHit[] {
  if (evidence.some((hit) => hit.url === "/about/")) return evidence;
  const aboutChunk = bundle.chunks.find((chunk) => chunk.url === "/about/" && chunk.heading === "")
    ?? bundle.chunks.find((chunk) => chunk.url === "/about/" && chunk.text.includes("霍世杰"));
  if (!aboutChunk) return evidence;
  const aboutHit: ChunkHit = { ...aboutChunk, score: evidence.length > 0 ? evidence[evidence.length - 1].score : 1 };
  const result = [aboutHit, ...evidence];
  return result.slice(0, TOP_K);
}
