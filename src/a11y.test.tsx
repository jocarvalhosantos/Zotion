// @vitest-environment jsdom
// A4: varredura axe-core do App real (home, editor de documento e base de dados).
// Falhas de acessibilidade devem ficar zeradas — cada correção de ARIA/contraste
// ganha a garantia de que não volta a aparecer.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import axe from "axe-core";
import App from "./App";

let root: Root | null = null;

async function renderApp(): Promise<void> {
  document.title = "Zotion — teste de acessibilidade";
  document.body.innerHTML = "";
  const container = document.createElement("div");
  container.id = "root";
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<App />);
  });
}

function clickButtonByText(text: string): void {
  const button = Array.from(document.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim().startsWith(text));
  if (!button) throw new Error(`Botão não encontrado para o teste: ${text}`);
  act(() => { button.click(); });
}

async function axeViolations(): Promise<typeof axe.AxeResults["violations"]> {
  const results = await axe.run(document.body, { resultTypes: ["violations"] });
  return results.violations;
}

function describeViolations(violations: typeof axe.AxeResults["violations"]): string {
  return violations.map((violation) => `[${violation.id}] ${violation.help}: ${violation.nodes.map((node) => node.target.join(" ")).join(" | ")}`).join("\n");
}

beforeAll(async () => {
  await renderApp();
});

afterAll(() => {
  root?.unmount();
});

test("home do workspace não tem violações de acessibilidade", async () => {
  const violations = await axeViolations();
  expect(describeViolations(violations), describeViolations(violations)).toBe("");
});

test("editor de bloco (página de documento) não tem violações de acessibilidade", async () => {
  clickButtonByText("Nova página");
  // Digita um título para o editor ganhar conteúdo.
  const title = document.querySelector<HTMLInputElement>(".page-title-input");
  if (title) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(title, "Página de teste a11y");
    act(() => { title.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const violations = await axeViolations();
  expect(describeViolations(violations), describeViolations(violations)).toBe("");
});

test("base de dados (tabela) não tem violações de acessibilidade", async () => {
  clickButtonByText("Nova base de dados");
  const violations = await axeViolations();
  expect(describeViolations(violations), describeViolations(violations)).toBe("");
});
