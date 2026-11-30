import "katex/dist/katex.min.css";

/** KaTeX is loaded on demand so the editor bundle only pays for it once used. */
export async function latexToHtml(latex: string, displayMode = true): Promise<string> {
  const module = await import("katex");
  return module.default.renderToString(latex.trim() || "\\;", {
    displayMode,
    throwOnError: false,
    strict: false,
    output: "html",
    trust: false,
    maxExpand: 1000,
    maxSize: 50,
  });
}
