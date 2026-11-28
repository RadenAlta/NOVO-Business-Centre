import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Exercise the actual private Shell without exporting production internals or importing app/network modules.
// Real React elements/server rendering + a controlled useState adapter; no DOM/browser or network is launched.
const source = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("App.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const shell = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "Shell")!;
const navigation = ast.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => declaration.name.getText(ast) === "navigation"))!;
const compiled = ts.transpileModule(navigation.getText(ast) + "\n" + shell.getText(ast), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.React },
}).outputText;
type Element = ReactElement<Record<string, unknown>>;
function elements(node: React.ReactNode): Element[] {
  if (!React.isValidElement(node)) return [];
  const element = node as Element;
  return [element, ...React.Children.toArray(element.props.children as React.ReactNode).flatMap(elements)];
}
function fixture(initial = false) {
  let open = initial;
  const stub = () => null;
  const deps = {
    React, useState: () => [open, (value: boolean) => { open = value; }], NavLink, Navigate, Route, Routes,
    Bot: stub, Bus: stub, Landmark: stub, LayoutDashboard: stub, Tags: stub, UsersRound: stub,
    LogOut: stub, Menu: stub, ShoppingBasket: stub, Store: stub, Utensils: stub, WalletCards: stub, X: stub,
    DashboardPage: stub, MasterDataPage: stub, PosPage: stub, ShuttlePage: stub, CateringPage: stub,
    FundingPage: stub, FinancingPage: stub, PurchasingPage: stub, AssistantPage: stub,
    ActivityClassificationPage: stub, ActivityHistoryPage: stub, ReportingPage: stub, BackupPage: stub,
  };
  const Shell = new Function(...Object.keys(deps), compiled + "\nreturn Shell;")(...Object.values(deps)) as (props: object) => ReactElement;
  const tree = () => Shell({ session: { user: { id: "synthetic", name: "Synthetic OWNER", role: "OWNER" }, tenant: { id: "synthetic" } }, onSignOut: async () => undefined, logoutError: "", signingOut: false });
  const button = () => elements(tree()).find(el => el.type === "button" && el.props.className === "mobile-menu")!;
  const panel = () => elements(tree()).find(el => el.type === "aside")!;
  const markup = () => renderToStaticMarkup(<MemoryRouter initialEntries={["/activities"]}>{tree()}</MemoryRouter>);
  return { tree, button, panel, markup };
}

describe("protected mobile navigation disclosure", () => {
  it("renders a native named toggle with a real controlled panel and initial closed state", () => {
    const f = fixture();
    expect(f.button().type).toBe("button");
    expect(f.button().props["aria-label"]).toBe("Buka navigasi");
    expect(f.button().props["aria-expanded"]).toBe(false);
    expect(f.button().props["aria-controls"]).toBe(f.panel().props.id);
    expect(f.panel().props.className).toBe("sidebar ");
    expect(f.markup()).toContain('aria-expanded="false"');
  });
  it("toggles actual state and panel class closed/open/closed through the native click handler", () => {
    const f = fixture();
    (f.button().props.onClick as () => void)();
    expect(f.button().props["aria-expanded"]).toBe(true);
    expect(f.panel().props.className).toBe("sidebar open");
    expect(f.markup()).toContain('aria-expanded="true"');
    (f.button().props.onClick as () => void)();
    expect(f.button().props["aria-expanded"]).toBe(false);
    expect(f.panel().props.className).toBe("sidebar ");
  });
  it("preserves native keyboard activation rather than installing fake key handlers", () => {
    const f = fixture();
    expect(f.button().props.onKeyDown).toBeUndefined();
    expect(f.button().props.onKeyUp).toBeUndefined();
    expect(f.button().props.disabled).not.toBe(true);
    expect(typeof f.button().props.onClick).toBe("function");
    // Enter/Space -> click is the browser's native button contract; live key dispatch remains E2E-only.
  });
  it("closes on an existing navigation link without altering its route", () => {
    const f = fixture(true);
    const link = elements(f.tree()).find(el => el.type === NavLink && el.props.to === "/activities")!;
    (link.props.onClick as () => void)();
    expect(f.button().props["aria-expanded"]).toBe(false);
    expect(link.props.to).toBe("/activities");
  });
  it("retains every desktop route and one navigation tree at both states", () => {
    const expected = ["/", "/master-data", "/pos", "/shuttle", "/catering", "/funding", "/financing", "/purchasing", "/assistant", "/activity-classification", "/activities", "/reports", "/admin/backups"];
    for (const state of [false, true]) {
      const f = fixture(state), all = elements(f.tree());
      expect(all.filter(el => el.type === NavLink).map(el => el.props.to)).toEqual(expected);
      expect(all.filter(el => el.type === "nav")).toHaveLength(1);
      expect(f.markup()).toContain('id="novo-navigation"');
    }
  });
  it("keeps the existing desktop and mobile visibility CSS contract", () => {
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
    expect(css).toContain(".mobile-menu { display: none; }");
    expect(css).toMatch(/@media \(max-width: 760px\).*\.sidebar \{ visibility: hidden; transform: translateX\(-100%\)/s);
    expect(css).toContain(".sidebar.open { visibility: visible; transform: translateX(0); }");
  });
});
