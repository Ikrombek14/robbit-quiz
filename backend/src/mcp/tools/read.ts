import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "../../prisma.js";
import { quizAccess } from "../../lib/quizAccess.js";
import { parseSlide } from "../../lib/slides.js";
import { listItems } from "../../lib/slideItems.js";
import { CATALOGS, CATALOG_LABELS, loadLessons, slideStats } from "../../lib/lessons.js";
import { normalizeUploadUrl, publicUploadUrl } from "../../lib/uploadedImage.js";
import { guard, ok, run, McpToolError, type McpContext } from "../context.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ---- Faqat o'qish tool'lari (1-bosqich). Hech narsani o'zgartirmaydi. ----

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const SLIDE_ID_NOTE =
  "Diqqat: ustoz muharrirda quizni saqlaganda slayd id'lari yangilanadi — doim eng oxirgi get_quiz natijasidagi id'larni ishlating.";

function clip(s: unknown, n = 120): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// Slaydning bir qatorli qisqa sarlavhasi (ro'yxat uchun)
function slideHeadline(kind: string, data: any): string {
  if (kind === "QUESTION") return clip(data?.text) || "(matnsiz savol)";
  if (Array.isArray(data?.elements)) {
    const texts = data.elements
      .filter((e: any) => e?.type === "text" && String(e.text ?? "").trim())
      .sort((a: any, b: any) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
    if (texts.length > 0) return clip(texts[0].text);
    return "(kontent slayd)";
  }
  return clip(data?.title || data?.body) || "(kontent slayd)";
}

// To'liq slayd ma'lumoti — qalam chizmalarining (draw) nuqtalari juda katta bo'lgani uchun
// faqat soni ko'rsatiladi (Claude'ga keraksiz yuk).
// Rasm elementlari va imageUrl uchun fullUrl — ustoz/ilova rasmni ochib ko'ra olsin.
function slimData(data: any): any {
  if (!data) return data;
  if (!Array.isArray(data.elements)) {
    const full = publicUploadUrl(data.imageUrl);
    return full ? { ...data, fullImageUrl: full } : data;
  }
  return {
    ...data,
    elements: data.elements.map((e: any) => {
      if (e?.type === "draw") return { ...e, points: undefined, pointCount: Array.isArray(e.points) ? e.points.length : 0 };
      if (e?.type === "image") {
        const full = publicUploadUrl(e.url);
        return full ? { ...e, fullUrl: full } : e;
      }
      return e;
    }),
  };
}

/** Slayd data'sida shu rasm qayerda ishlatilgan (element id'lari / maydon nomlari). */
function imageSpots(data: any, url: string): string[] {
  const spots: string[] = [];
  if (!data) return spots;
  if (data.imageUrl === url) spots.push("imageUrl");
  for (const e of Array.isArray(data.elements) ? data.elements : []) if (e?.type === "image" && e.url === url) spots.push(`element:${e.id}`);
  if (data.background?.type === "image" && data.background.value === url) spots.push("background");
  (Array.isArray(data.options) ? data.options : []).forEach((o: any, i: number) => {
    if (o?.imageUrl === url) spots.push(`option:${i}`);
  });
  return spots;
}

async function linkedQuizIds(): Promise<string[]> {
  const rows = await Promise.all([
    prisma.lessonPlan.findMany({ where: { quizId: { not: null } }, select: { quizId: true } }),
    prisma.workshop.findMany({ where: { quizId: { not: null } }, select: { quizId: true } }),
    prisma.extraLesson.findMany({ where: { quizId: { not: null } }, select: { quizId: true } }),
    prisma.newCurriculumLesson.findMany({ where: { quizId: { not: null } }, select: { quizId: true } }),
  ]);
  return [...new Set(rows.flat().map((r) => r.quizId!).filter(Boolean))];
}

export function registerReadTools(server: McpServer, ctx: McpContext): void {
  server.registerTool(
    "list_folders",
    {
      title: "Papkalar ro'yxati",
      description:
        "Foydalanuvchining Robbit Quiz kutubxonasidagi papkalar (ichma-ich: parentId — ota papka, null = yuqori daraja). " +
        "Har papkada quizlar soni. Admin barcha ustozlarning papkalarini ko'radi (owner bilan).",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    () =>
      run(async () => {
        const me = await guard(ctx, "quiz:read");
        const folders = await prisma.folder.findMany({
          where: me.isAdmin ? {} : { teacherId: me.id },
          orderBy: { name: "asc" },
          take: 1000,
          include: { _count: { select: { quizzes: true } }, teacher: { select: { name: true } } },
        });
        return ok({
          folders: folders.map((f) => ({
            id: f.id,
            name: f.name,
            parentId: f.parentId,
            quizCount: f._count.quizzes,
            ...(me.isAdmin && f.teacherId !== me.id ? { owner: f.teacher.name } : {}),
          })),
        });
      }),
  );

  server.registerTool(
    "list_quizzes",
    {
      title: "Quizlarni qidirish",
      description:
        "Quizlarni nom bo'yicha qidiradi. source='mine' — foydalanuvchining o'z quizlari (admin uchun — hammasi); " +
        "source='curriculum' — o'quv dasturga biriktirilgan umumiy quizlar. folderId bilan papka bo'yicha cheklash mumkin. " +
        "Natijada canEdit — foydalanuvchi shu quizni tahrirlay oladimi.",
      inputSchema: {
        query: z.string().max(200).optional().describe("Nomida qidiriladigan matn (katta-kichik harf farqsiz)"),
        folderId: z.string().max(100).optional().describe("Faqat shu papkadagi quizlar"),
        source: z.enum(["mine", "curriculum"]).optional().describe("Standart: mine"),
        limit: z.number().int().min(1).max(100).optional().describe("Standart: 50"),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const me = await guard(ctx, "quiz:read");
        const source = args.source ?? "mine";
        const where: any = {};
        if (source === "curriculum") where.id = { in: await linkedQuizIds() };
        else if (!me.isAdmin) where.teacherId = me.id;
        if (args.query?.trim()) where.title = { contains: args.query.trim(), mode: "insensitive" };
        if (args.folderId) where.folderId = args.folderId;
        const quizzes = await prisma.quiz.findMany({
          where,
          orderBy: { updatedAt: "desc" },
          take: args.limit ?? 50,
          include: { _count: { select: { slides: true } }, teacher: { select: { name: true } } },
        });
        const canWrite = me.scopes.includes("quiz:write");
        return ok({
          quizzes: quizzes.map((q) => {
            const own = q.teacherId === me.id;
            return {
              id: q.id,
              title: q.title,
              folderId: q.folderId,
              slideCount: q._count.slides,
              updatedAt: q.updatedAt,
              ...(own ? {} : { owner: q.teacher.name }),
              // Admin — hammasi; aks holda o'zi yoki o'quv dasturdagi (curriculum) quiz
              canEdit: canWrite && (me.isAdmin || own || source === "curriculum"),
            };
          }),
        });
      }),
  );

  server.registerTool(
    "get_quiz",
    {
      title: "Quiz va slaydlari",
      description:
        "Bitta quiz: nomi, tavsifi va slaydlarning qisqa ro'yxati (id, tartib raqami — position 1 dan, " +
        "kind: CONTENT|QUESTION, type: savol turi, title — qisqa sarlavha). Slaydning to'liq mazmuni uchun get_slide. " +
        SLIDE_ID_NOTE,
      inputSchema: { quizId: z.string().min(1).max(100) },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const me = await guard(ctx, "quiz:read");
        const access = await quizAccess(me.id, args.quizId);
        if (!access?.view) throw new McpToolError("Quiz topilmadi yoki uni ko'rish huquqingiz yo'q.");
        const quiz = await prisma.quiz.findUnique({
          where: { id: args.quizId },
          include: { slides: { orderBy: { order: "asc" } }, folder: { select: { id: true, name: true } } },
        });
        if (!quiz) throw new McpToolError("Quiz topilmadi.");
        return ok({
          id: quiz.id,
          title: quiz.title,
          description: quiz.description,
          shuffle: quiz.shuffle,
          folder: quiz.folder,
          updatedAt: quiz.updatedAt,
          // Yozuvchi tool'lar (add_slide, update_slide) shu versiyani talab qiladi
          version: quiz.version,
          canEdit: access.edit && me.scopes.includes("quiz:write"),
          slideCount: quiz.slides.length,
          slides: quiz.slides.map((s, i) => {
            const p = parseSlide(s);
            return { id: s.id, position: i + 1, kind: s.kind, type: s.type, title: slideHeadline(s.kind, p.data) };
          }),
        });
      }),
  );

  server.registerTool(
    "get_slide",
    {
      title: "Slaydning to'liq ma'lumoti",
      description:
        "Bitta slaydning to'liq ma'lumoti: kind, type, data (savol matni, variantlar va to'g'ri javoblar, juftliklar, " +
        "tartib elementlari yoki kontent slayd kanvas elementlari), notes (ustoz izohi), timeLimit (soniya), points. " +
        "O'zgartirishdan oldin har doim shu tool bilan joriy holatni o'qing. " +
        SLIDE_ID_NOTE,
      inputSchema: { quizId: z.string().min(1).max(100), slideId: z.string().min(1).max(100) },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const me = await guard(ctx, "quiz:read");
        const access = await quizAccess(me.id, args.quizId);
        if (!access?.view) throw new McpToolError("Quiz topilmadi yoki uni ko'rish huquqingiz yo'q.");
        const slides = await prisma.slide.findMany({ where: { quizId: args.quizId }, orderBy: { order: "asc" } });
        const idx = slides.findIndex((s) => s.id === args.slideId);
        if (idx < 0) {
          throw new McpToolError("Slayd topilmadi — quiz muharrirda saqlangan bo'lishi mumkin. get_quiz bilan yangi ro'yxatni oling.");
        }
        const p = parseSlide(slides[idx]);
        const q = await prisma.quiz.findUnique({ where: { id: args.quizId }, select: { version: true } });
        // items — edit_slide_items uchun itemId'lar (FAQAT shu quizVersion uchun amal qiladi)
        const items = listItems({ kind: p.kind as "QUESTION" | "CONTENT", type: p.type as any, data: p.data, notes: p.notes, timeLimit: p.timeLimit, points: p.points });
        return ok({
          quizId: args.quizId,
          quizVersion: q?.version,
          position: idx + 1,
          slideCount: slides.length,
          ...p,
          data: slimData(p.data),
          ...(items ? { items, itemsNote: `itemId'lar faqat quizVersion=${q?.version} uchun amal qiladi` } : {}),
        });
      }),
  );

  server.registerTool(
    "list_lessons",
    {
      title: "Darslar ro'yxati",
      description:
        "Platformadagi darslar (o'quv dasturlar, workshoplar, qo'shimcha darslar) va ularga biriktirilgan quiz (slaydlar to'plami). " +
        "Har darsda: catalog + lessonId (attach_quiz_to_lesson uchun), guruh (fan/yosh/yil yoki modul), nomi va quiz tarkibi — " +
        "kontent slaydlar va savollar soni. missing='quiz' — quiz biriktirilmagan darslar; missing='questions' — quizi bor, " +
        "lekin bitta ham savol (QUESTION slayd) yo'q darslar. query — dars nomi yoki guruhida qidirish.",
      inputSchema: {
        catalog: z.enum(CATALOGS).optional().describe("curriculum | new_curriculum | workshop | extra (standart: hammasi)"),
        query: z.string().max(200).optional(),
        missing: z.enum(["quiz", "questions"]).optional(),
        limit: z.number().int().min(1).max(200).optional().describe("Standart: 100"),
        offset: z.number().int().min(0).optional(),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        await guard(ctx, "quiz:read");
        let rows = await loadLessons(args.catalog);
        const q = args.query?.trim().toLowerCase();
        if (q) rows = rows.filter((l) => l.title.toLowerCase().includes(q) || l.group.toLowerCase().includes(q));
        const quizIds = [...new Set(rows.map((l) => l.quizId).filter((x): x is string => !!x))];
        const [stats, quizzes] = await Promise.all([
          slideStats(quizIds),
          prisma.quiz.findMany({ where: { id: { in: quizIds } }, select: { id: true, title: true } }),
        ]);
        const titles = new Map(quizzes.map((x) => [x.id, x.title]));
        // Biriktirilgan quiz o'chirilgan bo'lsa — dars quizsiz hisoblanadi
        const view = rows.map((l) => {
          const has = l.quizId && titles.has(l.quizId);
          const st = has ? (stats.get(l.quizId!) ?? { content: 0, questions: 0 }) : null;
          return {
            catalog: l.catalog,
            catalogLabel: CATALOG_LABELS[l.catalog],
            lessonId: l.id,
            group: l.group,
            title: l.title,
            order: l.order,
            quiz: has ? { id: l.quizId, title: titles.get(l.quizId!), contentSlides: st!.content, questionSlides: st!.questions } : null,
          };
        });
        const filtered =
          args.missing === "quiz" ? view.filter((l) => !l.quiz)
            : args.missing === "questions" ? view.filter((l) => l.quiz && l.quiz.questionSlides === 0)
              : view;
        const offset = args.offset ?? 0;
        const limit = args.limit ?? 100;
        return ok({ total: filtered.length, offset, lessons: filtered.slice(offset, offset + limit) });
      }),
  );

  server.registerTool(
    "find_image_usages",
    {
      title: "Rasm qayerda ishlatilgan",
      description:
        "Bitta rasm (/uploads/... yoki https://robbitquiz.uz/uploads/...) qaysi quiz va slaydlarda ishlatilganini topadi — " +
        "masalan xato rasmni barcha nusxa quizlarda almashtirish uchun. Faqat o'zingiz ko'ra oladigan quizlar " +
        "(admin — hammasi). Natijada slayd tartib raqami va rasm turgan joy: imageUrl, element:<id>, option:<n>, background.",
      inputSchema: {
        url: z.string().min(1).max(1000),
        limit: z.number().int().min(1).max(200).optional().describe("Standart: 100"),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        const me = await guard(ctx, "quiz:read");
        const url = normalizeUploadUrl(args.url);
        if (!url) throw new McpToolError("[INVALID_IMAGE_URL] Faqat /uploads/... yoki https://robbitquiz.uz/uploads/... rasm qidiriladi.");
        const scope = me.isAdmin ? {} : { quiz: { OR: [{ teacherId: me.id }, { id: { in: await linkedQuizIds() } }] } };
        const rows = await prisma.slide.findMany({
          where: { data: { contains: url }, ...scope },
          select: { id: true, quizId: true, order: true, data: true },
          take: 1000,
        });
        const hits = rows
          .map((r) => {
            let d: any = null;
            try {
              d = JSON.parse(r.data);
            } catch {
              d = null;
            }
            return { ...r, spots: imageSpots(d, url) };
          })
          .filter((r) => r.spots.length > 0);
        const quizIds = [...new Set(hits.map((h) => h.quizId))];
        const [quizzes, allSlides] = await Promise.all([
          prisma.quiz.findMany({ where: { id: { in: quizIds } }, select: { id: true, title: true, version: true } }),
          prisma.slide.findMany({ where: { quizId: { in: quizIds } }, select: { id: true, quizId: true }, orderBy: { order: "asc" } }),
        ]);
        const qmap = new Map(quizzes.map((q) => [q.id, q]));
        const position = new Map<string, number>();
        const seen = new Map<string, number>();
        for (const s of allSlides) {
          const n = (seen.get(s.quizId) ?? 0) + 1;
          seen.set(s.quizId, n);
          position.set(s.id, n);
        }
        const usages = hits
          .map((h) => ({
            quizId: h.quizId,
            quizTitle: qmap.get(h.quizId)?.title ?? "?",
            quizVersion: qmap.get(h.quizId)?.version,
            slideId: h.id,
            position: position.get(h.id) ?? null,
            spots: h.spots,
          }))
          .sort((a, b) => a.quizTitle.localeCompare(b.quizTitle) || (a.position ?? 0) - (b.position ?? 0));
        const limit = args.limit ?? 100;
        return ok({ url, fullUrl: publicUploadUrl(url), total: usages.length, usages: usages.slice(0, limit) });
      }),
  );
}
