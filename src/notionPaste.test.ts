// @vitest-environment jsdom
// C3: colagem do clipboard do Notion real — parser v3 (fallback), parser
// Notion-aware do HTML (primário) e aprimoramento com o JSON v3.
import { describe, expect, it } from "vitest";
import { enrichNotionBlocksFromV3, isNotionClipboard, NOTION_BLOCKS_MIME, parseNotionBlocksV3, notionHtmlToBlocks, richTitleToHtml } from "./notionPaste";

const htmlShell = (fragment: string) => `<html><body><!--StartFragment-->${fragment}<!-- notionvc: 11111111-2222-3333-4444-555555555555 --><!--EndFragment--></body></html>`;

describe("isNotionClipboard", () => {
  it("detecta o MIME v3 ou page-source", () => {
    expect(isNotionClipboard(["text/plain", NOTION_BLOCKS_MIME])).toBe(true);
    expect(isNotionClipboard(["text/html", "text/_notion-page-source-production"])).toBe(true);
    expect(isNotionClipboard(["text/plain", "text/html"])).toBe(false);
  });
});

describe("richTitleToHtml", () => {
  it("converte marks em HTML e mantém texto puro", () => {
    const { html, text } = richTitleToHtml([
      ["Escolha "],
      ["negrito", [["b"]]],
      [" e "],
      ["link", [["a", "https://exemplo.com"]]],
      [" e "],
      ["data", [["d", { type: "date", start_date: "2026-12-05" }]]],
    ]);
    expect(html).toContain("<strong>negrito</strong>");
    expect(html).toContain('<a href="https://exemplo.com" rel="noopener" target="_blank">link</a>');
    expect(html).toContain("5 de dezembro de 2026");
    expect(text).toBe("Escolha negrito e link e 5 de dezembro de 2026");
  });

  it("escapa HTML digitado no texto", () => {
    const { html, text } = richTitleToHtml([["<b>literal</b>"]]);
    expect(html).toBe("");
    expect(text).toBe("<b>literal</b>");
  });

  it("ignora entrada inválida", () => {
    expect(richTitleToHtml("texto")).toEqual({ html: "", text: "" });
    expect(richTitleToHtml(undefined)).toEqual({ html: "", text: "" });
  });
});

function v3Block(id: string, value: Record<string, unknown>, extra: Record<string, Record<string, unknown>> = {}) {
  const block: Record<string, unknown> = { [id]: { value } };
  for (const [key, val] of Object.entries(extra)) block[key] = { value: val };
  return { blockId: id, blockSubtree: { __version__: 3, block } };
}

describe("parseNotionBlocksV3 (fallback sem HTML)", () => {
  it("converte tipos comuns e aninhados", () => {
    const json = JSON.stringify({
      action: "copy",
      blocks: [
        v3Block("t1", { id: "t1", type: "text", properties: { title: [["Parágrafo", []]] } }),
        v3Block("h1", { id: "h1", type: "header", properties: { title: [["Título", []]] } }),
        v3Block("h3", { id: "h3", type: "sub_sub_header", properties: { title: [["Sub-sub", []]] } }),
        v3Block("div", { id: "div", type: "divider" }),
        v3Block("todo", { id: "todo", type: "to_do_list", properties: { title: [["Fazer", []]], checked: true } }),
        v3Block("code", { id: "code", type: "code", properties: { code: "console.log(1)", language: "javascript" } }),
        v3Block("quote", { id: "quote", type: "quote", properties: { title: [["Citação", []]] } }),
        v3Block("img", { id: "img", type: "image", properties: { source: "https://exemplo.com/img.png", caption: [["Legenda", []]] } }),
        v3Block("bm", { id: "bm", type: "bookmark", properties: { url: "https://exemplo.com", title: [["Site", []]] } }),
        v3Block("eq", { id: "eq", type: "equation", properties: { latex: "a^2+b^2" } }),
        v3Block(
          "tab",
          { id: "tab", type: "table", content: ["r1", "r2"] },
          {
            r1: { id: "r1", type: "table_row", properties: { cells: [[["A", []]], [["B", []]]] } },
            r2: { id: "r2", type: "table_row", properties: { cells: [[["1", []]], [["2", []]]] } },
          },
        ),
      ],
    });
    const blocks = parseNotionBlocksV3(json);
    expect(blocks).not.toBeNull();
    const byType = (type: string) => blocks!.filter((b) => b.type === type);
    expect(byType("paragraph").map((b) => b.text)).toEqual(["Parágrafo"]);
    expect(byType("heading1").map((b) => b.text)).toEqual(["Título"]);
    expect(byType("heading3").map((b) => b.text)).toEqual(["Sub-sub"]);
    expect(byType("divider")).toHaveLength(1);
    expect(byType("todo")[0]).toMatchObject({ text: "Fazer", checked: true });
    expect(byType("code")[0]).toMatchObject({ text: "console.log(1)", language: "javascript" });
    expect(byType("quote").map((b) => b.text)).toEqual(["Citação"]);
    expect(byType("image")[0]).toMatchObject({ url: "https://exemplo.com/img.png", text: "Legenda" });
    expect(byType("bookmark")[0]).toMatchObject({ url: "https://exemplo.com", text: "Site" });
    expect(byType("equation")[0]).toMatchObject({ equation: "a^2+b^2" });
    const table = byType("table")[0];
    expect(table.tableMarkdown).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |");
  });

  it("resolve toggle (clássico e de heading) e callout com ícone", () => {
    const json = JSON.stringify({
      blocks: [
        v3Block("tog", { id: "tog", type: "toggle", properties: { title: [["Abrir", []]] }, content: ["togc"] }, { togc: { id: "togc", type: "text", properties: { title: [["filho", []]] } } }),
        v3Block("th", { id: "th", type: "sub_header", properties: { title: [["Título toggle", []]] }, format: { toggleable: true }, content: ["thc"] }, { thc: { id: "thc", type: "text", properties: { title: [["corpo", []]] } } }),
        v3Block("co", { id: "co", type: "callout", format: { page_icon: "💡", block_color: "gray_background" }, content: ["coc1", "coc2"] }, {
          coc1: { id: "coc1", type: "text", properties: { title: [["Atenção", [["b"]]]] } },
          coc2: { id: "coc2", type: "text", properties: { title: [["detalhe", []]] } },
        }),
      ],
    });
    const blocks = parseNotionBlocksV3(json);
    const toggle = blocks!.find((b) => b.type === "toggle" && b.text === "Abrir")!;
    expect(toggle.children).toHaveLength(1);
    expect(toggle.children![0].text).toBe("filho");
    const toggleHeading = blocks!.find((b) => b.type === "toggle" && b.text === "Título toggle")!;
    expect(toggleHeading.children![0].text).toBe("corpo");
    const callout = blocks!.find((b) => b.type === "callout")!;
    expect(callout).toMatchObject({ text: "Atenção", calloutIcon: "💡" });
    expect(blocks![blocks!.indexOf(callout) + 1]).toMatchObject({ type: "paragraph", text: "detalhe" });
  });

  it("aplaina colunas e ignora entrada inválida", () => {
    const json = JSON.stringify({
      blocks: [
        v3Block("cl", { id: "cl", type: "column_list", content: ["a", "b"] }, {
          a: { id: "a", type: "column", content: ["a1"] },
          b: { id: "b", type: "column", content: ["b1"] },
          a1: { id: "a1", type: "text", properties: { title: [["coluna A", []]] } },
          b1: { id: "b1", type: "text", properties: { title: [["coluna B", []]] } },
        }),
      ],
    });
    const blocks = parseNotionBlocksV3(json);
    expect(blocks!.map((b) => b.text)).toEqual(["coluna A", "coluna B"]);
    expect(parseNotionBlocksV3("não é json")).toBeNull();
    expect(parseNotionBlocksV3("{}")).toBeNull();
  });

  it("resolve subpage link (sem subtree) pelo anchor no HTML", () => {
    const pageId = "9f6a3b2c-1d4e-4f50-8a6b-7c8d9e0f1a2b";
    const json = JSON.stringify({ blocks: [{ blockId: pageId }] });
    const html = htmlShell(`<p><a href="https://app.notion.com/p/Pagina-de-Teste-9f6a3b2c1d4e4f508a6b7c8d9e0f1a2b?pvs=21">Página de teste</a></p>`);
    const blocks = parseNotionBlocksV3(json, html);
    expect(blocks).toHaveLength(1);
    expect(blocks![0]).toMatchObject({ type: "bookmark", text: "Página de teste", url: expect.stringContaining("app.notion.com") });
  });
});

describe("notionHtmlToBlocks (primário)", () => {
  it("converte callout por marcadores literais com ícone e lista interna", () => {
    const html = htmlShell(
      '<p>&lt;aside&gt;<br>\n💰</p><p><strong>Resumo</strong></p><ul><li><strong>Total:</strong> R$ 1.000,00</li><li><em>nota</em><br>\n&lt;/aside&gt;</li></ul>',
    );
    const blocks = notionHtmlToBlocks(html);
    const callout = blocks.find((b) => b.type === "callout")!;
    expect(callout).toMatchObject({ text: "Resumo", calloutIcon: "💰" });
    expect(callout.rich).toContain("<strong>Resumo</strong>");
    // A lista interna vira irmãos logo após o callout.
    const after = blocks.slice(blocks.indexOf(callout) + 1);
    expect(after.map((b) => b.type)).toEqual(["bulleted", "bulleted"]);
    expect(after.map((b) => b.text)).toEqual(["Total: R$ 1.000,00", "nota"]);
  });

  it("detecta toggle (<li> com múltiplos <p>) e lista aninhada", () => {
    const html = htmlShell(
      '<ul><li><p>Título do toggle</p><p><strong>filho</strong></p></ul><ul><li>Pai<ul><li>filho aninhado</li></ul></li></ul>',
    );
    const blocks = notionHtmlToBlocks(html);
    const toggle = blocks.find((b) => b.type === "toggle")!;
    expect(toggle.text).toBe("Título do toggle");
    expect(toggle.children).toHaveLength(1);
    expect(toggle.children![0].text).toBe("filho");
    const list = blocks.find((b) => b.type === "bulleted")!;
    expect(list.text).toBe("Pai");
    expect(list.children).toEqual([expect.objectContaining({ type: "bulleted", text: "filho aninhado" })]);
  });

  it("mantém headings, tabela, divisor, quebras e link", () => {
    const html = htmlShell(
      "<h2>Seção</h2><h3>Subseção</h3><hr><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2|3</td></tr></tbody></table><p>linha1<br>linha2</p><p><a href=\"https://exemplo.com\">exemplo</a></p>",
    );
    const blocks = notionHtmlToBlocks(html);
    expect(blocks.map((b) => b.type)).toEqual(["heading2", "heading3", "divider", "table", "paragraph", "paragraph"]);
    expect(blocks[0].text).toBe("Seção");
    expect((blocks[3] as { tableMarkdown?: string }).tableMarkdown).toBe("| A | B |\n| --- | --- |\n| 1 | 2\\|3 |");
    expect(blocks[4].text).toBe("linha1\nlinha2");
    expect(blocks[5].rich).toContain('<a href="https://exemplo.com"');
  });

  it("fecha callout aberta sem marcador no fim do documento", () => {
    const html = htmlShell('<p>&lt;aside&gt;<br>⚠️</p><p>sem fechamento</p>');
    const blocks = notionHtmlToBlocks(html);
    const callout = blocks.find((b) => b.type === "callout")!;
    expect(callout).toMatchObject({ text: "sem fechamento", calloutIcon: "⚠️" });
  });

  it("ignora conteúdo vazio", () => {
    expect(notionHtmlToBlocks("")).toEqual([]);
    expect(notionHtmlToBlocks(htmlShell("<p>   </p>"))).toEqual([]);
  });
});

describe("enrichNotionBlocksFromV3", () => {
  it("aplica linguagem de code e estado de todo por match de texto", () => {
    const v3 = JSON.stringify({
      blocks: [
        v3Block("code", { id: "code", type: "code", properties: { code: "console.log(1)", language: "javascript" } }),
        v3Block("todo", { id: "todo", type: "to_do_list", properties: { title: [["Fazer", []]], checked: true } }),
      ],
    });
    const enriched = enrichNotionBlocksFromV3(
      [
        { id: "b1", type: "code" as const, text: "console.log(1)" },
        { id: "b2", type: "todo" as const, text: "fazer " },
        { id: "b3", type: "paragraph" as const, text: "intacto" },
      ],
      v3,
    );
    expect(enriched[0].language).toBe("javascript");
    expect(enriched[1].checked).toBe(true);
    expect(enriched[2]).toMatchObject({ type: "paragraph" });
  });

  it("é inofensivo com JSON inválido", () => {
    const input = [{ id: "b1", type: "code" as const, text: "x" }];
    expect(enrichNotionBlocksFromV3(input, "ruim")).toBe(input);
    expect(enrichNotionBlocksFromV3([], "")).toEqual([]);
  });
});
