import DOMPurify from "dompurify";
import { makeId } from "./model";
import type { BlockType, ContentBlock } from "./model";

/**
 * Converte HTML genérico colado da web (ou do Notion) em blocos Zotion (#4b).
 * O HTML é sanitizado com DOMPurify antes de qualquer leitura de conteúdo.
 */

const STRUCTURE_TAGS = ["a", "blockquote", "br", "code", "del", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "img", "li", "ol", "p", "pre", "s", "span", "strong", "table", "tbody", "td", "th", "thead", "tr", "u", "ul", "input"];
const STRUCTURE_ATTRS = ["href", "rel", "target", "src", "alt", "title", "type", "checked", "class", "aria-checked"];
const INLINE_TAGS = ["a", "b", "br", "code", "del", "em", "i", "s", "span", "strong", "sub", "sup", "mark", "u"];
const INLINE_ATTRS = ["href", "rel", "target"];

export function sanitizeStructure(html: string, extraTags: string[] = []): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...STRUCTURE_TAGS, ...extraTags],
    ALLOWED_ATTR: STRUCTURE_ATTRS,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "video", "audio"],
  });
}

export function inlineRich(element: Element): string {
  const clone = document.createElement("div");
  clone.innerHTML = element.innerHTML;
  return DOMPurify.sanitize(clone.innerHTML, { ALLOWED_TAGS: INLINE_TAGS, ALLOWED_ATTR: INLINE_ATTRS, FORBID_TAGS: ["script", "style", "iframe"] });
}

export function cleanText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/\s+\n/g, "\n").trim();
}

export function cellText(cell: Element): string {
  return (cell.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
}

export function tableToMarkdown(table: HTMLTableElement): string {
  const rows = Array.from(table.querySelectorAll("tr"));
  if (!rows.length) return "";
  const cellsOf = (row: Element) => Array.from(row.querySelectorAll("th,td")).map(cellText);
  const header = cellsOf(rows[0]);
  const body = rows.slice(1).map(cellsOf);
  const width = Math.max(1, header.length, ...body.map((row) => row.length));
  const pad = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? "");
  const line = (cells: string[]) => `| ${cells.map((cell) => cell || " ").join(" | ")} |`;
  const lines = [line(pad(header)), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`];
  for (const row of body) lines.push(line(pad(row)));
  return lines.join("\n");
}

export function block(type: BlockType, text: string, extra?: Partial<ContentBlock>): ContentBlock {
  return { id: makeId("block"), type, text, ...extra };
}

function elementToBlocks(element: Element): ContentBlock[] {
  const tag = element.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) {
    const text = cleanText(element.textContent ?? "");
    if (!text) return [];
    return [block(`heading${Math.min(3, Number(tag[1]))}` as BlockType, text, { rich: inlineRich(element) })];
  }
  if (tag === "p") {
    const text = cleanText(element.textContent ?? "");
    if (!text) return [];
    return [block("paragraph", text, { rich: inlineRich(element) })];
  }
  if (tag === "ul" || tag === "ol") {
    const baseType = tag === "ol" ? "numbered" : "bulleted";
    const items: ContentBlock[] = [];
    for (const child of Array.from(element.children)) {
      if (child.tagName.toLowerCase() !== "li") continue;
      const checkbox = child.querySelector("input[type=checkbox]");
      const ariaChecked = child.getAttribute("aria-checked");
      const isTodo = checkbox !== null || ariaChecked !== null;
      const text = cleanText(child.textContent ?? "");
      if (!text) continue;
      if (isTodo) items.push(block("todo", text, { checked: checkbox ? checkbox.hasAttribute("checked") : ariaChecked === "true", rich: inlineRich(child) }));
      else items.push(block(baseType, text, { rich: inlineRich(child) }));
    }
    return items;
  }
  if (tag === "blockquote") {
    const text = cleanText(element.textContent ?? "");
    if (!text) return [];
    return [block("quote", text, { rich: inlineRich(element) })];
  }
  if (tag === "pre") {
    const code = element.querySelector("code");
    const language = /language-([\w+-]+)/.exec(code?.className ?? "")?.[1];
    const text = (code ?? element).textContent ?? "";
    if (!text.trim()) return [];
    return [block("code", text.replace(/\n$/, ""), language ? { language } : undefined)];
  }
  if (tag === "table") {
    const markdown = tableToMarkdown(element as HTMLTableElement);
    return markdown ? [block("table", "", { tableMarkdown: markdown })] : [];
  }
  if (tag === "img") {
    const url = (element as HTMLImageElement).getAttribute("src") ?? "";
    if (!/^https?:\/\//i.test(url)) return [];
    return [block("image", (element as HTMLImageElement).alt || "Imagem", { url })];
  }
  if (tag === "hr") return [block("divider", "")];
  return [];
}

export function htmlToBlocks(html: string): ContentBlock[] {
  if (!html.trim()) return [];
  const container = document.createElement("div");
  container.innerHTML = sanitizeStructure(html);
  const blocks: ContentBlock[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = cleanText(node.textContent ?? "");
      if (text) blocks.push(block("paragraph", text));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === "body" || tag === "div") {
      const children = Array.from(element.children);
      if (children.length) {
        for (const child of children) walk(child);
        return;
      }
      const text = cleanText(element.textContent ?? "");
      if (text) blocks.push(block("paragraph", text, { rich: inlineRich(element) }));
      return;
    }
    blocks.push(...elementToBlocks(element));
  };
  for (const child of Array.from(container.childNodes)) walk(child);
  return blocks;
}
