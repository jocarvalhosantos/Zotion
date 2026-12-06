import { unzipSync } from "fflate";
import type { ContentBlock, Page } from "./model";
import { markdownToPage } from "./templates";

/**
 * Importa um .zip exportado pelo Notion (páginas .md + pasta /assets de imagens).
 *
 * Perdas documentadas (ver docs/notion-zip-import.md):
 * - Databases do Notion chegam como tabelas markdown (viram tabela de texto na página).
 * - Synced blocks são ignorados (o export grava apenas a primeira ocorrência em markdown).
 * - Imagens são embutidas como data URL e ficam armazenadas no IndexedDB deste navegador.
 */

const TEXT_FILE = /\.(md|markdown|txt)$/i;
const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const SKIP_BASENAMES = new Set(["notion-export-instructions.md", "notion-export-instructions.txt"]);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface NotionZipImportResult {
  pages: Page[];
  embeddedImages: number;
  skippedFiles: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  return btoa(binary);
}

function referenceBasename(reference: string): string {
  const withoutQuery = reference.split(/[?#]/, 1)[0];
  const segments = withoutQuery.split("/");
  return (segments[segments.length - 1] || withoutQuery).toLowerCase();
}

function embedZipImages(page: Page, images: Map<string, string>): number {
  let embedded = 0;
  for (const block of page.blocks) {
    if (block.type !== "paragraph") continue;
    const match = /^!\[([^\]]*)\]\(([^()\s]+)\)$/.exec(block.text.trim());
    if (!match) continue;
    const dataUrl = images.get(referenceBasename(match[2]));
    if (!dataUrl) continue;
    const next: ContentBlock = { ...block, type: "image", imageData: dataUrl, text: match[1] || (page.title || "Imagem") };
    page.blocks[page.blocks.indexOf(block)] = next;
    embedded += 1;
  }
  return embedded;
}

export function importNotionZip(zipBytes: ArrayBuffer): NotionZipImportResult {
  const entries = unzipSync(new Uint8Array(zipBytes));
  const images = new Map<string, string>();
  for (const [name, data] of Object.entries(entries)) {
    if (name.endsWith("/") || !data.length || data.length > MAX_IMAGE_BYTES) continue;
    const basename = name.split("/").pop() ?? name;
    const dot = basename.lastIndexOf(".");
    if (dot < 0) continue;
    const mime = IMAGE_MIME[basename.slice(dot + 1).toLowerCase()];
    if (mime) images.set(basename.toLowerCase(), `data:${mime};base64,${bytesToBase64(data)}`);
  }
  const decoder = new TextDecoder();
  const pages: Page[] = [];
  let embeddedImages = 0;
  let skippedFiles = 0;
  for (const [name, data] of Object.entries(entries)) {
    if (name.endsWith("/")) continue;
    const basename = name.split("/").pop() ?? name;
    if (!TEXT_FILE.test(basename) || SKIP_BASENAMES.has(basename.toLowerCase())) {
      skippedFiles += 1;
      continue;
    }
    const page = markdownToPage(decoder.decode(data), basename);
    embeddedImages += embedZipImages(page, images);
    pages.push(page);
  }
  return { pages, embeddedImages, skippedFiles };
}
