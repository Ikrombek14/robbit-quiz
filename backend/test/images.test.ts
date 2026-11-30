import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { prisma } from "../src/prisma.js";
import { UPLOADS_DIR } from "../src/routes/upload.js";
import { buildApp, listen, resetDb, makeTeacher, connect } from "./helpers.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const app = buildApp();
let srv: { url: string; close: () => Promise<void> };
const clients: Client[] = [];
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a3d6e2a10000000049454e44ae426082",
  "hex",
);
const files: string[] = [];
function upload(name: string, content: Buffer = PNG): string {
  fs.writeFileSync(path.join(UPLOADS_DIR, name), content);
  files.push(name);
  return `/uploads/${name}`;
}

beforeAll(async () => {
  srv = await listen(app);
});
beforeEach(resetDb);
afterAll(async () => {
  for (const c of clients) await c.close().catch(() => {});
  for (const f of files) fs.rmSync(path.join(UPLOADS_DIR, f), { force: true });
  await srv.close();
  await prisma.$disconnect();
});

async function mcp(accessToken: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${srv.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }));
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { error: r.isError ? (r.content[0].text as string) : null, data: r.isError ? null : JSON.parse(r.content[0].text) };
  };
  return call;
}

const OLD = "/uploads/test-old-image.webp";
const canvas = (els: any[]) => JSON.stringify({ v: 2, background: { type: "color", value: "#fff" }, elements: els });
const bigImg = { id: "wgbig", type: "image", x: 0, y: 0, w: 1280, h: 720, rotation: 0, z: 0, url: OLD, fit: "cover" };
const smallImg = { id: "wgsmall", type: "image", x: 10, y: 10, w: 100, h: 100, rotation: 0, z: 2, url: "/uploads/logo.png", fit: "contain" };
const text = { id: "wgtxt", type: "text", x: 100, y: 100, w: 400, h: 80, rotation: 0, z: 1, text: "Kod" };

async function setup(els: any[] = [bigImg, smallImg, text]) {
  const t = await makeTeacher({ canCreate: true });
  const quiz = await prisma.quiz.create({
    data: {
      title: "Python: Ichki kutubxona",
      teacherId: t.id,
      slides: { create: [{ order: 0, kind: "CONTENT", data: canvas(els) }, { order: 1, kind: "CONTENT", data: JSON.stringify({ title: "Sahifa 2", body: "", imageUrl: OLD }) }] },
    },
    include: { slides: { orderBy: { order: "asc" } } },
  });
  const c = await connect(app, t.jwt);
  return { t, quiz, call: await mcp(c.tokens!.access_token), canvasId: quiz.slides[0].id, pageId: quiz.slides[1].id };
}
const elementsOf = async (slideId: string) => JSON.parse((await prisma.slide.findUniqueOrThrow({ where: { id: slideId } })).data).elements as any[];

describe("update_slide — kanva slayddagi rasm elementini almashtirish", () => {
  it("faqat url o'zgaradi; preview va eski/yangi rasm havolalari; tarixga yoziladi", async () => {
    const { quiz, call, canvasId } = await setup();
    const NEW = upload("test-new-image.png");
    const p = await call("update_slide", { quizId: quiz.id, quizVersion: 1, slideId: canvasId, changes: { elements: [{ id: "wgbig", url: NEW }] } });
    expect(p.error).toBeNull();
    expect(p.data.status).toBe("confirmation_required");
    expect(p.data.preview).toContain("«Python: Ichki kutubxona», 1-slayd");
    expect(p.data.preview).toContain(`Element wgbig (rasm): ${OLD} → ${NEW}`);
    expect(p.data.beforeThumbUrl).toBe(`http://localhost:4000${OLD}`);
    expect(p.data.afterThumbUrl).toBe(`http://localhost:4000${NEW}`);

    const done = await call("confirm_action", { actionId: p.data.actionId });
    expect(done.error).toBeNull();
    const els = await elementsOf(canvasId);
    expect(els).toHaveLength(3); // yangi element qo'shilmagan
    expect(els[0]).toEqual({ ...bigImg, url: NEW });
    expect(els[1]).toEqual(smallImg);
    expect(els[2]).toEqual(text);
    const rev = await prisma.quizRevision.findFirstOrThrow({ where: { quizId: quiz.id } });
    expect(JSON.stringify(rev.snapshot)).toContain(OLD); // eski holat tarixda — tiklash mumkin
  });

  it("bir chaqiruvda bir nechta element: url, fit, rotation, z", async () => {
    const { quiz, call, canvasId } = await setup();
    const NEW = upload("test-multi.png");
    const p = await call("update_slide", {
      quizId: quiz.id, quizVersion: 1, slideId: canvasId,
      changes: { elements: [{ id: "wgbig", url: NEW, fit: "contain" }, { id: "wgtxt", rotation: 15, z: 5 }] },
    });
    await call("confirm_action", { actionId: p.data.actionId });
    const els = await elementsOf(canvasId);
    expect(els[0]).toMatchObject({ url: NEW, fit: "contain", w: 1280 });
    expect(els[2]).toMatchObject({ rotation: 15, z: 5, text: "Kod" });
  });

  it("xato kodlari va 'yo hammasi, yo hech biri'", async () => {
    const { quiz, call, canvasId } = await setup();
    const NEW = upload("test-codes.png");
    const notImage = upload("test-not-image.png", Buffer.from("<html>salom</html>"));
    const u = (changes: any, quizVersion = 1) => call("update_slide", { quizId: quiz.id, quizVersion, slideId: canvasId, changes });

    expect((await u({ elements: [{ id: "wgtxt", url: NEW }] })).error).toContain("[INVALID_FIELD_FOR_ELEMENT_TYPE]");
    expect((await u({ elements: [{ id: "yoq", url: NEW }] })).error).toContain("[ELEMENT_NOT_FOUND]");
    expect((await u({ elements: [{ id: "wgbig", url: "https://evil.example.com/a.png" }] })).error).toContain("[INVALID_IMAGE_URL]");
    expect((await u({ elements: [{ id: "wgbig", url: "/uploads/mavjud-emas.png" }] })).error).toContain("[INVALID_IMAGE_URL]");
    expect((await u({ elements: [{ id: "wgbig", url: notImage }] })).error).toContain("[INVALID_IMAGE_URL]");
    expect((await u({ elements: [{ id: "wgbig", url: "/uploads/../.env" }] })).error).toContain("[INVALID_IMAGE_URL]");
    expect((await u({ elements: [{ id: "wgbig", url: NEW }] }, 7)).error).toContain("[VERSION_CONFLICT]");
    // Bittasi xato — hech biri saqlanmaydi (taklif ham yaratilmaydi)
    expect((await u({ elements: [{ id: "wgbig", url: NEW }, { id: "yoq", z: 1 }] })).error).toContain("[ELEMENT_NOT_FOUND]");
    expect(await prisma.mcpPendingAction.count()).toBe(0);
    expect((await elementsOf(canvasId))[0].url).toBe(OLD);
  });

  it("imageUrl import qilingan rasm ustiga yangisini QO'SHMAYDI — elements[{id,url}] ga yo'naltiradi", async () => {
    const { quiz, call, canvasId } = await setup();
    const r = await call("update_slide", { quizId: quiz.id, quizVersion: 1, slideId: canvasId, changes: { imageUrl: upload("test-stack.png") } });
    expect(r.error).toContain("[USE_ELEMENT_URL]");
    expect(await elementsOf(canvasId)).toHaveLength(3);
  });

  it("tasdiqlash paytida fayl yo'qolgan bo'lsa — bajarilmaydi", async () => {
    const { quiz, call, canvasId } = await setup();
    const NEW = upload("test-vanish.png");
    const p = await call("update_slide", { quizId: quiz.id, quizVersion: 1, slideId: canvasId, changes: { elements: [{ id: "wgbig", url: NEW }] } });
    fs.rmSync(path.join(UPLOADS_DIR, "test-vanish.png"));
    const r = await call("confirm_action", { actionId: p.data.actionId });
    expect(r.error).toContain("[INVALID_IMAGE_URL]");
    expect((await elementsOf(canvasId))[0].url).toBe(OLD);
  });
});

describe("replace_slide_image", () => {
  it("kanva slayd — eng katta rasm elementi almashadi", async () => {
    const { quiz, call, canvasId } = await setup();
    const NEW = upload("test-replace.png");
    const p = await call("replace_slide_image", { quizId: quiz.id, quizVersion: 1, slideId: canvasId, url: NEW });
    expect(p.error).toBeNull();
    expect(p.data.preview).toContain("Element wgbig (rasm)");
    await call("confirm_action", { actionId: p.data.actionId });
    const els = await elementsOf(canvasId);
    expect(els[0].url).toBe(NEW);
    expect(els[1].url).toBe("/uploads/logo.png");
  });

  it("sahifa slaydi (PDF/NotebookLM) — imageUrl almashadi", async () => {
    const { quiz, call, pageId } = await setup();
    const NEW = upload("test-page.png");
    const p = await call("replace_slide_image", { quizId: quiz.id, quizVersion: 1, slideId: pageId, url: NEW });
    await call("confirm_action", { actionId: p.data.actionId });
    expect(JSON.parse((await prisma.slide.findUniqueOrThrow({ where: { id: pageId } })).data)).toEqual({ title: "Sahifa 2", body: "", imageUrl: NEW });
  });

  it("bir xil o'lchamli ikki rasm — AMBIGUOUS_IMAGE; rasmsiz — NO_IMAGE", async () => {
    const twin = { ...bigImg, id: "twin2" };
    const { quiz, call, canvasId } = await setup([bigImg, twin]);
    const NEW = upload("test-amb.png");
    expect((await call("replace_slide_image", { quizId: quiz.id, quizVersion: 1, slideId: canvasId, url: NEW })).error).toContain("[AMBIGUOUS_IMAGE]");
    const other = await setup([text]);
    expect((await other.call("replace_slide_image", { quizId: other.quiz.id, quizVersion: 1, slideId: other.canvasId, url: NEW })).error).toContain("[NO_IMAGE]");
  });
});

describe("get_slide va find_image_usages", () => {
  it("get_slide rasmlar uchun to'liq URL qaytaradi", async () => {
    const { quiz, call, canvasId, pageId } = await setup();
    const s = await call("get_slide", { quizId: quiz.id, slideId: canvasId });
    expect(s.data.data.elements[0].fullUrl).toBe(`http://localhost:4000${OLD}`);
    const pg = await call("get_slide", { quizId: quiz.id, slideId: pageId });
    expect(pg.data.data.fullImageUrl).toBe(`http://localhost:4000${OLD}`);
  });

  it("rasm qaysi quiz va slaydlarda ishlatilgan — faqat ko'ra oladiganlari", async () => {
    const { t, quiz, call } = await setup();
    // Nusxa quiz (o'zining)
    await prisma.quiz.create({ data: { title: "Nusxa", teacherId: t.id, slides: { create: [{ order: 0, kind: "QUESTION", type: "SINGLE", data: JSON.stringify({ text: "?", imageUrl: OLD, options: [] }) }] } } });
    // Birovning shaxsiy quizi — ko'rinmasligi kerak
    const other = await makeTeacher({ canCreate: true });
    await prisma.quiz.create({ data: { title: "Begona", teacherId: other.id, slides: { create: [{ order: 0, kind: "CONTENT", data: canvas([bigImg]) }] } } });

    const r = await call("find_image_usages", { url: OLD });
    expect(r.error).toBeNull();
    expect(r.data.total).toBe(3);
    expect(r.data.usages.map((u: any) => [u.quizTitle, u.position, u.spots])).toEqual([
      ["Nusxa", 1, ["imageUrl"]],
      [quiz.title, 1, ["element:wgbig"]],
      [quiz.title, 2, ["imageUrl"]],
    ]);
  });
});
