import assert from "node:assert/strict";
import { test } from "node:test";
import { validateVector } from "../src/knowledge.ts";
import { cosineSimilarity, diversifyChunks, ensureAboutIntro, findChunksByQuery } from "../src/retrieve.ts";
import { chunk, createFixtureBundle } from "./harness.ts";

test("余弦相似度识别同向、正交和零向量", () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 1]) - 1 / Math.sqrt(2)) < 1e-12);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(Number.isNaN(cosineSimilarity([0, 0], [1, 0])), true);
  assert.equal(Number.isNaN(cosineSimilarity([1, 0], [Number.NaN, 0])), true);
  assert.match(validateVector([], 2) ?? "", /空/);
  assert.match(validateVector([0, 0], 2) ?? "", /零/);
  assert.match(validateVector([1], 2) ?? "", /维度/);
});

test("低分命中不会因为排在前面就被当成证据", async () => {
  const bundle = await createFixtureBundle([
    chunk({ id: "near", text: "接近但不够", url: "/posts/near-topic/", vector: [1, 1], title: "接近" }),
    chunk({ id: "exact", text: "完全对应", url: "/posts/exact-topic/", vector: [1, 0], title: "对应" }),
  ]);
  const hits = findChunksByQuery(bundle, [1, 0], 5);
  assert.equal(hits[0]?.id, "exact");
  assert.equal(hits.filter((hit) => hit.score >= 0.9).length, 1);
  assert.equal(hits.filter((hit) => hit.score >= 0.9)[0]?.url, "/posts/exact-topic/");
});

test("查询向量维度不一致时检索直接失败", async () => {
  const bundle = await createFixtureBundle([
    chunk({ id: "only", text: "正文", url: "/posts/only-topic/", vector: [1, 0] }),
  ]);
  assert.throws(() => findChunksByQuery(bundle, [1, 0, 0], 5), /维度/);
});

test("多样化检索限制同一文档切片数，避免单篇长文占满证据", async () => {
  const bundle = await createFixtureBundle([
    chunk({ id: "interview-1", text: "面试一", url: "/posts/interview/", vector: [1, 0, 0] }),
    chunk({ id: "interview-2", text: "面试二", url: "/posts/interview/", heading: "二", vector: [0.99, 0, 0] }),
    chunk({ id: "interview-3", text: "面试三", url: "/posts/interview/", heading: "三", vector: [0.98, 0, 0] }),
    chunk({ id: "about", title: "关于", text: "关于", url: "/about/", vector: [0, 1, 0] }),
    chunk({ id: "other", text: "其他", url: "/posts/other/", vector: [0.97, 0, 0] }),
  ]);
  const hits = findChunksByQuery(bundle, [1, 0, 0], 5);
  assert.deepEqual(hits.map((hit) => hit.url), [
    "/posts/interview/",
    "/posts/interview/",
    "/posts/interview/",
    "/posts/other/",
    "/about/",
  ]);
  const diverse = diversifyChunks(hits, { maxPerDocument: 2, finalLimit: 5 });
  assert.ok(diverse.length >= 4);
  assert.equal(diverse.filter((hit) => hit.url === "/posts/interview/").length, 2);
  assert.ok(diverse.some((hit) => hit.url === "/about/"));
  assert.ok(diverse.some((hit) => hit.url === "/posts/other/"));
});

test("个人问题证据缺少关于页时会被补齐", async () => {
  const bundle = await createFixtureBundle([
    chunk({ id: "about-intro", title: "关于", text: "大家好，我是霍世杰，从业 9 年。", url: "/about/", vector: [0, 1, 0] }),
    chunk({ id: "other", text: "其他", url: "/posts/other/", vector: [1, 0, 0] }),
  ]);
  const evidence = findChunksByQuery(bundle, [1, 0, 0], 5).filter((hit) => hit.url !== "/about/");
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0]?.url, "/posts/other/");
  const withAbout = ensureAboutIntro(evidence, bundle);
  assert.ok(withAbout.some((hit) => hit.url === "/about/"));
  assert.equal(withAbout.length, 2); // 不超过 TOP_K，且原 evidence 只有 1 个
});
