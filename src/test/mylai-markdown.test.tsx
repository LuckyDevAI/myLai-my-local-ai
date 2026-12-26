import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown, safeUrl } from "@/components/mylai/Markdown";
import { I18nProvider } from "@/lib/i18n";
import type { DesktopBridge } from "@/lib/mylai/desktop";

const show = (text: string) => { localStorage.setItem("mylai.lang", "it"); return render(<I18nProvider><Markdown text={text} /></I18nProvider>).container; };
afterEach(() => { cleanup(); delete window.mylai; localStorage.clear(); vi.unstubAllGlobals(); });

describe("Answers in Markdown", () => {
  it("renders headings, lists, tables and emphasis", () => {
    const box = show("# Titolo\n\nTesto **forte** e `codice`.\n\n- uno\n- due\n\n| a | b |\n| - | - |\n| 1 | 2 |\n");
    expect(screen.getByRole("heading", { name: "Titolo" })).toBeInTheDocument();
    expect(box.querySelector("strong")?.textContent).toBe("forte");
    expect(box.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
  it("shows code blocks with their language and copies exactly the code", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const box = show("Prima:\n\n```python\nprint('ciao')\nx = 1 < 2\n```\n\n```\nsenza linguaggio\n```\n");
    expect(box.querySelectorAll("pre")).toHaveLength(2);
    expect(screen.getByText("python")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Copia codice" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("print('ciao')\nx = 1 < 2"));
    await screen.findByRole("button", { name: "Copiato" });
  });
  it("does not interpret raw HTML", () => {
    const box = show('Ciao <img src="https://evil.example/x.png" onerror="alert(1)"> <script>alert(1)</script>\n\n<iframe src="https://evil.example"></iframe>\n\n<div onclick="x()">blocco</div>\n\n<style>body{display:none}</style>');
    expect(box.querySelectorAll("img, script, iframe, style, [onclick], [onerror], object, embed, form, video, audio, link, meta")).toHaveLength(0);
  });
  it("never loads images, remote or embedded: only their description is shown", () => {
    const box = show("![grafico](https://evil.example/pixel.png?id=42) e ![x](data:image/png;base64,AAAA) e ![](http://a.example/b.gif)");
    expect(box.querySelectorAll("img, picture, source, svg image")).toHaveLength(0);
    expect(box.innerHTML).not.toContain("evil.example");
    expect(box.textContent).toContain("[immagine non caricata: grafico]");
  });
  it("keeps only https links; they open in the system browser, not in the app window", () => {
    const openExternal = vi.fn(async () => {});
    window.mylai = { app: { openExternal } } as unknown as DesktopBridge;
    const box = show("[sicuro](https://example.com/a?b=1) [http](http://example.com) [js](javascript:alert(1)) [file](file:///etc/passwd) [dati](data:text/html,x) [rel](/admin) [mail](mailto:a@b.c) <https://auto.example>");
    const links = [...box.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://example.com/a?b=1", "https://auto.example"]);
    expect(links.every((a) => a.target === "_blank" && a.rel.includes("noopener") && a.rel.includes("noreferrer"))).toBe(true);
    for (const label of ["http", "js", "file", "dati", "rel", "mail"]) expect(screen.getByText(label).closest("a")).toBeNull(); // still readable, not clickable
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    links[0]!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith("https://example.com/a?b=1");
  });
  it("accepts only https addresses", () => {
    expect(safeUrl("https://example.com/x")).toBe("https://example.com/x");
    for (const bad of ["http://example.com", "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "file:///c:/x", "//example.com", "/x", "vbscript:x", "https://exa mple.com", " javascript:x"]) expect(safeUrl(bad)).toBe("");
  });
});
