import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { UPLOADS_DIR } from "../routes/upload.js";

// ---- Serverdagi (/uploads) rasm fayllari bilan ishlash ----

/** Fayl turini mazmunidan aniqlaymiz (kengaytma/mimetype'ga ishonmaymiz). */
export function sniffImage(buf: Buffer): "png" | "jpg" | "webp" | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

const UPLOAD_PATH = /^\/uploads\/([A-Za-z0-9._-]{1,200})$/;

/**
 * "/uploads/x.webp" yoki "https://robbitquiz.uz/uploads/x.webp" → "/uploads/x.webp".
 * Boshqa domen, query/hash yoki yo'l chiqib ketishi ("..") — null.
 */
export function normalizeUploadUrl(u: string): string | null {
  const s = String(u ?? "").trim();
  if (UPLOAD_PATH.test(s) && !s.includes("..")) return s;
  try {
    const url = new URL(s);
    const own = new URL(config.mcp.issuerUrl);
    if (url.protocol !== "https:" || url.host !== own.host || url.search || url.hash) return null;
    return UPLOAD_PATH.test(url.pathname) && !url.pathname.includes("..") ? url.pathname : null;
  } catch {
    return null;
  }
}

/** /uploads/... uchun tashqi (to'liq) manzil — ustoz brauzerda ochib ko'rishi uchun. */
export function publicUploadUrl(u: unknown): string | null {
  const s = typeof u === "string" ? u : "";
  return UPLOAD_PATH.test(s) ? `${config.mcp.issuerUrl}${s}` : null;
}

/** Fayl serverda bormi va PNG/JPEG/WebP'mi. Xato bo'lsa — sababi (o'zbekcha), aks holda null. */
export async function checkUploadedImage(normalized: string): Promise<string | null> {
  const m = UPLOAD_PATH.exec(normalized);
  if (!m) return "manzil /uploads/... ko'rinishida emas";
  const file = path.join(UPLOADS_DIR, path.basename(m[1]));
  let fh: fs.FileHandle | null = null;
  try {
    fh = await fs.open(file, "r");
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return sniffImage(buf.subarray(0, bytesRead)) ? null : "fayl PNG, JPEG yoki WebP rasm emas";
  } catch {
    return "fayl serverda topilmadi (avval create_image_upload bilan yuklang)";
  } finally {
    await fh?.close();
  }
}
