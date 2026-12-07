import type { BlockType, ContentBlock } from "./model";
import { block, cleanText, inlineRich, sanitizeStructure, tableToMarkdown } from "./webPaste";

/**
 * Colagem do clipboard do Notion real (protocolo v3, C3).
 *
 * O Notion 7.40+ cola quatro MIMEs. Os MIMEs proprietários identificam a
 * origem; o conteúdo completo e confiável está em `text/html` (ver
 * docs/notion-paste-c3.md): o JSON v3 é incompleto para alguns blocos
 * (subpage links, synced blocks) e só é usado como fallback e para
 * aprimorar o resultado (linguagem de código, estado de todo).
 *
 * Quirks do HTML do Notion tratados aqui (e não no colar genérico):
 * - Callout = marcadores literais `<aside>`/`</aside>` em parágrafos; o
 *   fechamento pode estar dentro do último `<li>` após um `<br>`.
 * - Toggle standalone = `<li>` com múltiplos `<p>` (sem lista aninhada).
 * - Lista aninhada = `<ul>` dentro de `<li>` (vira `children`).
 * - `<br>` dentro de bloco = quebra de linha (`\n` no texto).
 */

export const NOTION_BLOCKS_MIME = "text/_notion-blocks-v3-production";
export const NOTION_PAGE_MIME = "text/_notion-page-source-production";

export function isNotionClipboard(types: readonly string[]): boolean {
  return types.includes(NOTION_BLOCKS_MIME) || types.includes(NOTION_PAGE_MIME);
}

/* ------------------------------------------------------------------ */
/* Rich text v3: [[texto, [[marca, arg?], ...]], ...] → HTML do Zotion */
/* ------------------------------------------------------------------ */

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const MONTHS_PT = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function dateMarkText(mark: readonly unknown[]): string {
  const payload = mark[1];
  if (payload && typeof payload === "object" && "start_date" in payload) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String((payload as { start_date: string }).start_date));
    if (match) return `${Number(match[3])} de ${MONTHS_PT[Number(match[2]) - 1] ?? ""} de ${match[1]}`;
  }
  return "";
}

function partToHtml(text: string, marks?: readonly unknown[]): { html: string; text: string } {
  let html = escapeHtml(text);
  let plain = text;
  if (marks) {
    for (const mark of marks) {
      if (!Array.isArray(mark)) continue;
      const kind = String(mark[0]);
      if (kind === "a") html = `<a href="${escapeHtml(String(mark[1] ?? ""))}" rel="noopener" target="_blank">${html}</a>`;
      else if (kind === "h") html = `<mark>${html}</mark>`;
      else if (kind === "b") html = `<strong>${html}</strong>`;
      else if (kind === "i") html = `<em>${html}</em>`;
      else if (kind === "s") html = `<s>${html}</s>`;
      else if (kind === "u") html = `<u>${html}</u>`;
      else if (kind === "code") html = `<code>${html}</code>`;
      else if (kind === "d") {
        const formatted = dateMarkText(mark);
        html = escapeHtml(formatted);
        plain = formatted;
      }
    }
  }
  return { html, text: plain };
}

export function richTitleToHtml(title: unknown): { html: string; text: string } {
  if (!Array.isArray(title)) return { html: "", text: "" };
  const htmls: string[] = [];
  const texts: string[] = [];
  for (const part of title) {
    if (!Array.isArray(part)) continue;
    const text = String(part[0] ?? "");
    const marks = Array.isArray(part[1]) ? part[1] : undefined;
    const rendered = partToHtml(text, marks);
    if (rendered.html || rendered.text) {
      htmls.push(rendered.html);
      texts.push(rendered.text);
    }
  }
  const html = htmls.join("");
  return { html: /<[^>]+>/.test(html) ? html : "", text: cleanText(texts.join("")) };
}

/* --------------------------- */
/* Parser do JSON v3 (fallback) */
/* --------------------------- */

interface NotionV3Value {
  id?: string;
  type?: string;
  properties?: Record<string, unknown>;
  format?: Record<string, unknown>;
  content?: string[];
}

function childrenOf(value: NotionV3Value, map: Map<string, NotionV3Value>): NotionV3Value[] {
  const ids = Array.isArray(value.content) ? value.content : [];
  const found: NotionV3Value[] = [];
  for (const id of ids) {
    const child = map.get(String(id));
    if (child) found.push(child);
  }
  return found;
}

function isToggleableHeading(value: NotionV3Value): boolean {
  return value.format?.toggleable === true && Array.isArray(value.content) && value.content.length > 0;
}

function v3TableMarkdown(value: NotionV3Value, map: Map<string, NotionV3Value>): string {
  const grid: string[][] = [];
  for (const row of childrenOf(value, map)) {
    if (row.type !== "table_row") continue;
    const cells = Array.isArray(row.properties?.cells) ? row.properties.cells : [];
    grid.push(
      cells.map((cell) => {
        const text = richTitleToHtml(Array.isArray(cell) ? cell : (cell as { title?: unknown } | undefined)?.title).text;
        return text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
      }),
    );
  }
  if (!grid.length) return "";
  const width = Math.max(1, ...grid.map((row) => row.length));
  const pad = (row: string[]) => Array.from({ length: width }, (_, i) => row[i] ?? "");
  const line = (cells: string[]) => `| ${cells.map((cell) => cell || " ").join(" | ")} |`;
  const lines = [line(pad(grid[0])), `| ${Array.from({ length: width }, () => "---").join(" | ")} |`];
  for (const row of grid.slice(1)) lines.push(line(pad(row)));
  return lines.join("\n");
}

function v3BlockToZotion(value: NotionV3Value, map: Map<string, NotionV3Value>, refs: Map<string, { url: string; text: string }>): ContentBlock[] {
  const kids = childrenOf(value, map);
  const kidBlocks = () => kids.flatMap((child) => v3BlockToZotion(child, map, refs));
  switch (value.type) {
    case "header":
    case "sub_header":
    case "sub_sub_header": {
      if (isToggleableHeading(value)) {
        const { html, text } = richTitleToHtml(value.properties?.title);
        const children = kidBlocks();
        if (!text && !children.length) return [];
        return [block("toggle", text, { rich: html || undefined, collapsed: value.format?.collapsed === true, children: children.length ? children : undefined })];
      }
      const headingType = (value.type === "header" ? "heading1" : value.type === "sub_header" ? "heading2" : "heading3") as BlockType;
      const { html, text } = richTitleToHtml(value.properties?.title);
      if (!text) return [];
      return [block(headingType, text, { rich: html || undefined })];
    }
    case "bulleted_list":
    case "bulleted_list_item":
    case "numbered_list":
    case "numbered_list_item":
    case "quote":
    case "text":
    case "small_text": {
      const type = (value.type === "numbered_list" || value.type === "numbered_list_item" ? "numbered"
        : value.type === "bulleted_list" || value.type === "bulleted_list_item" ? "bulleted"
        : value.type === "quote" ? "quote" : "paragraph") as BlockType;
      const { html, text } = richTitleToHtml(value.properties?.title);
      if (!text) return [];
      return [block(type, text, { rich: html || undefined })];
    }
    case "to_do_list":
    case "to_do_list_item":
    case "todo": {
      const { html, text } = richTitleToHtml(value.properties?.title);
      if (!text) return [];
      return [block("todo", text, { rich: html || undefined, checked: value.properties?.checked === true })];
    }
    case "callout": {
      const icon = typeof value.format?.page_icon === "string" && value.format.page_icon ? value.format.page_icon : undefined;
      const children = kidBlocks();
      const first = children[0];
      if (!first) return [];
      const head = block("callout", first.text, { calloutIcon: icon, rich: first.rich });
      // O callout do Zotion é de linha única: o primeiro conteúdo entra no
      // destaque; o restante segue como blocos irmãos logo depois.
      return [head, ...children.slice(1)];
    }
    case "code": {
      const text = String(value.properties?.code ?? "");
      if (!text.trim()) return [];
      const language = typeof value.properties?.language === "string" && value.properties.language ? value.properties.language : undefined;
      return [block("code", text.replace(/\n$/, ""), language ? { language } : undefined)];
    }
    case "divider":
      return [block("divider", "")];
    case "toggle": {
      const { html, text } = richTitleToHtml(value.properties?.title);
      const children = kidBlocks();
      if (!text && !children.length) return [];
      return [block("toggle", text, { rich: html || undefined, collapsed: value.format?.collapsed === true, children: children.length ? children : undefined })];
    }
    case "table": {
      const markdown = v3TableMarkdown(value, map);
      return markdown ? [block("table", "", { tableMarkdown: markdown })] : [];
    }
    case "image": {
      const url = String(value.properties?.source ?? "");
      if (!url) return [];
      const caption = richTitleToHtml(value.properties?.caption).text || "Imagem";
      return [block("image", caption, { url })];
    }
    case "bookmark": {
      const url = String(value.properties?.url ?? "");
      if (!url) return [];
      const { html, text } = richTitleToHtml(value.properties?.title);
      return [block("bookmark", text || url, { url, rich: html || undefined })];
    }
    case "equation": {
      const latex = String(value.properties?.latex ?? "");
      return latex ? [block("equation", latex, { equation: latex })] : [];
    }
    case "embed": {
      const url = String(value.properties?.url ?? "");
      return url ? [block("embed", url, { url })] : [];
    }
    case "column_list":
    case "column":
    case "synced_block":
    case "synced_block_instance":
      // Sem tipo de duas colunas no Zotion: conteúdo aplainado na ordem.
      return kidBlocks();
    default: {
      // Subpage link / tipo desconhecido: tenta resolver pelo anchor no HTML.
      const ref = refs.get(String(value.id ?? ""));
      const { html, text } = richTitleToHtml(value.properties?.title);
      if (ref) {
        const label = text || ref.text;
        return [block("bookmark", label, { url: ref.url, rich: label ? `<a href="${escapeHtml(ref.url)}" rel="noopener" target="_blank">${escapeHtml(label)}</a>` : undefined })];
      }
      if (text || html) return [block("paragraph", text, { rich: html || undefined })];
      return [];
    }
  }
}

/** Anchors do HTML com o ID da página embutido na URL (`/p/<slug>-<32hex>`). */
function linkRefsFromHtml(html: string): Map<string, { url: string; text: string }> {
  const map = new Map<string, { url: string; text: string }>();
  if (!html) return map;
  const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const url = match[1];
    const segment = url.split(/[?#]/, 1)[0].split("/").pop() ?? "";
    const rawId = segment.slice(-32);
    if (!/^[0-9a-f]{32}$/i.test(rawId)) continue;
    const id = `${rawId.slice(0, 8)}-${rawId.slice(8, 12)}-${rawId.slice(12, 16)}-${rawId.slice(16, 20)}-${rawId.slice(20)}`;
    const text = match[2].replace(/<[^>]+>/g, "").trim() || segment.replace(/-[0-9a-f]{32}$/i, "").replace(/-/g, " ");
    if (!map.has(id)) map.set(id, { url, text });
  }
  return map;
}

export function parseNotionBlocksV3(json: string, html = ""): ContentBlock[] | null {
  if (!json.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { blocks?: unknown }).blocks)) return null;
  const entries = (parsed as { blocks: unknown[] }).blocks;
  const map = new Map<string, NotionV3Value>();
  for (const entry of entries) {
    const subtree = (entry as { blockSubtree?: { block?: Record<string, { value?: NotionV3Value }> } })?.blockSubtree?.block;
    if (!subtree || typeof subtree !== "object") continue;
    for (const [id, holder] of Object.entries(subtree)) {
      if (holder?.value) map.set(id, holder.value);
    }
  }
  const refs = linkRefsFromHtml(html);
  const out: ContentBlock[] = [];
  for (const entry of entries) {
    const id = String((entry as { blockId?: string })?.blockId ?? "");
    const root = (entry as { blockSubtree?: { block?: Record<string, { value?: NotionV3Value }> } })?.blockSubtree?.block?.[id]?.value;
    if (root) {
      out.push(...v3BlockToZotion(root, map, refs));
    } else {
      const ref = refs.get(id);
      if (ref) out.push(block("bookmark", ref.text, { url: ref.url, rich: `<a href="${escapeHtml(ref.url)}" rel="noopener" target="_blank">${escapeHtml(ref.text)}</a>` }));
    }
  }
  return out.length ? out : null;
}

/* -------------------------- */
/* Parser do HTML (primário)   */
/* -------------------------- */

function elementText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return cleanText(clone.textContent ?? "");
}

function stripLiteralMarker(root: Element, marker: string): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) nodes.push(node as Text);
  for (const textNode of nodes) textNode.nodeValue = (textNode.nodeValue ?? "").split(marker).join("");
}

function isEmoji(value: string): boolean {
  if (!value || value.length > 8) return false;
  return /^\p{Extended_Pictographic}/u.test(value) || /^[\u2600-\u27BF\u2B00-\u2BFF]/.test(value);
}

function elementToNotionBlock(el: Element, listToBlocks: (el: Element) => ContentBlock[]): ContentBlock[] {
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) {
    const text = elementText(el);
    if (!text) return [];
    const rich = inlineRich(el);
    return [block(`heading${Math.min(3, Number(tag[1]))}` as BlockType, text, { rich })];
  }
  if (tag === "p" || tag === "div") {
    const text = elementText(el);
    if (!text) return [];
    return [block("paragraph", text, { rich: inlineRich(el) })];
  }
  if (tag === "blockquote") {
    const text = elementText(el);
    if (!text) return [];
    return [block("quote", text, { rich: inlineRich(el) })];
  }
  if (tag === "pre") {
    const code = el.querySelector("code");
    const language = /language-([\w+-]+)/.exec(code?.className ?? "")?.[1];
    const text = (code ?? el).textContent ?? "";
    if (!text.trim()) return [];
    return [block("code", text.replace(/\n$/, ""), language ? { language } : undefined)];
  }
  if (tag === "table") {
    const markdown = tableToMarkdown(el as HTMLTableElement);
    return markdown ? [block("table", "", { tableMarkdown: markdown })] : [];
  }
  if (tag === "img") {
    const url = (el as HTMLImageElement).getAttribute("src") ?? "";
    if (!/^https?:\/\//i.test(url) && !url.startsWith("data:image/")) return [];
    return [block("image", (el as HTMLImageElement).alt || "Imagem", { url })];
  }
  if (tag === "hr") return [block("divider", "")];
  if (tag === "aside") {
    const kids: ContentBlock[] = [];
    for (const child of Array.from(el.children)) {
      const childTag = child.tagName.toLowerCase();
      kids.push(...(childTag === "ul" || childTag === "ol" ? listToBlocks(child) : elementToNotionBlock(child, listToBlocks)));
    }
    const first = kids[0];
    if (!first) return [];
    return [block("callout", first.text, { rich: first.rich }), ...kids.slice(1)];
  }
  return [];
}

export function notionHtmlToBlocks(html: string): ContentBlock[] {
  if (!html.trim()) return [];
  const container = document.createElement("div");
  container.innerHTML = sanitizeStructure(html, ["aside"]);
  const out: ContentBlock[] = [];
  let openCallout: { icon?: string; children: ContentBlock[] } | null = null;

  const closeCallout = () => {
    if (!openCallout) return;
    const children = openCallout.children;
    const first = children[0];
    out.push(block("callout", first?.text ?? "", { calloutIcon: openCallout.icon, rich: first?.rich }), ...children.slice(1));
    openCallout = null;
  };
  const push = (blocks: ContentBlock[]) => {
    if (openCallout) openCallout.children.push(...blocks);
    else out.push(...blocks);
  };

  const listToBlocks = (el: Element): ContentBlock[] => {
    const tag = el.tagName.toLowerCase();
    const baseType: BlockType = tag === "ol" ? "numbered" : "bulleted";
    const items: ContentBlock[] = [];
    for (const child of Array.from(el.children)) {
      if (child.tagName.toLowerCase() !== "li") continue;
      const li = child as HTMLElement;
      const nested = Array.from(li.children).filter((c) => c.tagName.toLowerCase() === "ul" || c.tagName.toLowerCase() === "ol");
      const checkbox = li.querySelector(":scope > input[type=checkbox]");
      const ariaChecked = li.getAttribute("aria-checked");
      const isTodo = checkbox !== null || ariaChecked !== null;
      const paragraphs = Array.from(li.children).filter((c) => c.tagName.toLowerCase() === "p");
      if (!isTodo && paragraphs.length > 1 && nested.length === 0) {
        // Toggle do Notion: primeiro <p> é o título, os demais são os filhos.
        const title = paragraphs[0];
        const children = paragraphs.slice(1).flatMap((p) => elementToNotionBlock(p, listToBlocks));
        const text = elementText(title);
        if (!text && !children.length) continue;
        items.push(block("toggle", text, { rich: inlineRich(title), children: children.length ? children : undefined }));
        continue;
      }
      const clone = li.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(":scope > ul, :scope > ol").forEach((n) => n.remove());
      const text = elementText(clone);
      if (!text) continue;
      const extra: Partial<ContentBlock> = {
        checked: isTodo ? (checkbox ? checkbox.hasAttribute("checked") : ariaChecked === "true") : undefined,
        rich: inlineRich(clone),
      };
      const children = nested.flatMap((n) => listToBlocks(n));
      if (children.length) extra.children = children;
      items.push(block(isTodo ? "todo" : baseType, text, extra));
    }
    return items;
  };

  const handle = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    const fullText = elementText(el);
    if (!openCallout && (tag === "p" || tag === "div") && fullText.trimStart().startsWith("<aside>")) {
      const rest = fullText.slice(fullText.indexOf("<aside>") + "<aside>".length);
      const lines = rest.split("\n").map((line) => line.trim());
      const iconLine = lines.find((line) => line.length > 0);
      openCallout = { icon: iconLine && isEmoji(iconLine) ? iconLine : undefined, children: [] };
      const extra = rest.replace(iconLine ?? "", "").replace(/\n/g, " ").trim();
      if (extra) push([block("paragraph", extra)]);
      return;
    }
    let work = el;
    if (openCallout && fullText.includes("</aside>")) {
      work = el.cloneNode(true) as Element;
      stripLiteralMarker(work, "</aside>");
    }
    let blocks: ContentBlock[];
    if (tag === "ul" || tag === "ol") blocks = listToBlocks(work);
    else blocks = elementToNotionBlock(work, listToBlocks);
    push(blocks);
    if (work !== el) closeCallout();
  };

  const walk = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "body" || tag === "div") {
      const children = Array.from(el.children);
      if (children.length) {
        for (const child of children) walk(child);
        return;
      }
      if (tag === "div") {
        const text = elementText(el);
        if (text) push([block("paragraph", text, { rich: inlineRich(el) })]);
      }
      return;
    }
    handle(el);
  };

  for (const child of Array.from(container.children)) walk(child);
  closeCallout();
  return out;
}

/* ------------------------------ */
/* Aprimoramento com o JSON v3     */
/* ------------------------------ */

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Preenche o que o HTML não carrega: linguagem de `code` e `checked` de todo (match por texto). */
export function enrichNotionBlocksFromV3(blocks: ContentBlock[], v3Json: string): ContentBlock[] {
  if (!blocks.length || !v3Json.trim()) return blocks;
  let parsed: unknown;
  try {
    parsed = JSON.parse(v3Json);
  } catch {
    return blocks;
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { blocks?: unknown }).blocks)) return blocks;
  const codeLanguages = new Map<string, string>();
  const todoChecked = new Map<string, boolean>();
  for (const entry of (parsed as { blocks: unknown[] }).blocks) {
    const subtree = (entry as { blockSubtree?: { block?: Record<string, { value?: NotionV3Value }> } })?.blockSubtree?.block;
    if (!subtree || typeof subtree !== "object") continue;
    for (const holder of Object.values(subtree)) {
      const value = holder?.value;
      if (!value || typeof value !== "object") continue;
      if (value.type === "code" && typeof value.properties?.language === "string" && value.properties.language) {
        codeLanguages.set(normalizeKey(String(value.properties?.code ?? "")), value.properties.language);
      }
      if ((value.type === "to_do_list" || value.type === "to_do_list_item" || value.type === "todo") && typeof value.properties?.checked === "boolean") {
        todoChecked.set(normalizeKey(richTitleToHtml(value.properties?.title).text), value.properties.checked);
      }
    }
  }
  if (!codeLanguages.size && !todoChecked.size) return blocks;
  return blocks.map((b) => {
    if (b.type === "code" && !b.language) {
      const language = codeLanguages.get(normalizeKey(b.text));
      if (language) return { ...b, language };
    }
    if (b.type === "todo") {
      const checked = todoChecked.get(normalizeKey(b.text));
      if (typeof checked === "boolean") return { ...b, checked };
    }
    return b;
  });
}
