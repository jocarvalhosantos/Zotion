// @vitest-environment jsdom
// B1 (regressão): o atalho "> " no caminho rich (contenteditable) do parágrafo
// precisa criar o toggle já com um parágrafo filho — bug real achado em
// produção: o toggle nascia vazio (sem children) quando a conversão vinha do
// onEditableInput em vez do onTextChange.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import App from "./App";

// jsdom não implementa innerText; o onEditableInput lê element.innerText.
Object.defineProperty(HTMLElement.prototype, "innerText", {
  configurable: true,
  get() { return this.textContent ?? ""; },
  set(value: string) { this.textContent = value; },
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

beforeAll(async () => {
  document.body.innerHTML = "";
  const container = document.createElement("div");
  container.id = "root";
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
  // Abre o editor de uma página de documento.
  act(() => {
    const button = Array.from(document.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim() === "Nova página");
    button?.click();
  });
});

afterAll(() => {
  root?.unmount();
});

function typeInEditable(element: HTMLElement, text: string) {
  act(() => {
    element.textContent = text;
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("atalho \"> \" cria toggle com parágrafo filho (caminho rich)", () => {
  const editable = document.querySelector<HTMLElement>(".block-editable");
  expect(editable, "editor de bloco não encontrado").not.toBeNull();
  typeInEditable(editable!, "> ");
  const toggle = document.querySelector(".editor-toggle");
  expect(toggle, "toggle não foi criado pelo atalho").not.toBeNull();
  expect(document.querySelector(".block-row .block-children"), "toggle não tem subárvore de filhos").not.toBeNull();
  expect(document.querySelectorAll(".block-row .block-children .block-row")).toHaveLength(1);
});

test("chevron colapsa/expande o toggle e persiste o estado (regressão B1)", () => {
  const trigger = () => document.querySelector<HTMLButtonElement>(".editor-toggle-trigger")!;
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  // clique colapsa (bug antigo: o handler era no-op e o estado nunca mudava)
  act(() => { trigger().click(); });
  expect(trigger().getAttribute("aria-expanded"), "toggle não colapsou").toBe("false");
  expect(document.querySelector(".block-children.is-collapsed"), "subárvore não foi ocultada").not.toBeNull();
  // clique de novo expande
  act(() => { trigger().click(); });
  expect(trigger().getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".block-children.is-collapsed")).toBeNull();
});
