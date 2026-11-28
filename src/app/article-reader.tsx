"use client";

import { useEffect, useState, type CSSProperties } from "react";
import type { Citation } from "@/lib/answer";
import { normalize, splitHighlight } from "@/lib/highlight";
import type { Artigo, NormaNode } from "@/lib/normas/parser";

type Page = { page: number; text: string; pageCount: number };
type Reading = { article?: Artigo; page: Page };

async function readPage(citation: Citation, number: number, signal: AbortSignal): Promise<Page> {
  const response = await fetch("/api/documents/" + encodeURIComponent(citation.docId) + "/pages/" + number, { signal });
  if (!response.ok) throw new Error("Não foi possível abrir a página da fonte.");
  return response.json() as Promise<Page>;
}

async function readArticle(citation: Citation, signal: AbortSignal): Promise<Reading> {
  const page = await readPage(citation, citation.page, signal);
  if (citation.artigo === undefined) return { page };

  const { parseNormas } = await import("@/lib/normas/parser");
  const pages = [page];
  let parsed = parseNormas(pages).artigos;
  let article = parsed.find(({ numero }) => numero === citation.artigo);

  while (!article && pages[0]!.page > 1) {
    pages.unshift(await readPage(citation, pages[0]!.page - 1, signal));
    parsed = parseNormas(pages).artigos;
    article = parsed.find(({ numero }) => numero === citation.artigo);
    if (parsed.some(({ numero }) => numero < citation.artigo!)) break;
  }
  while (article && parsed.at(-1) === article && pages.at(-1)!.page < page.pageCount) {
    pages.push(await readPage(citation, pages.at(-1)!.page + 1, signal));
    parsed = parseNormas(pages).artigos;
    article = parsed.find(({ numero }) => numero === citation.artigo);
  }
  return { article, page };
}

function NodeText({ text, citation, unit = false }: { text: string; citation: Citation; unit?: boolean }) {
  const { snippet, destaque } = citation;
  const normalized = normalize(text);
  const excerpt = normalize(snippet.replace(/…$/, ""));
  const match = unit
    ? excerpt && normalized.toLowerCase().startsWith(excerpt.toLowerCase())
      ? { before: "", match: normalized.slice(0, excerpt.length), after: normalized.slice(excerpt.length) }
      : null
    : splitHighlight(normalized, snippet);
  if (!match) return normalized;

  if (destaque && match.match.toLowerCase() === excerpt.toLowerCase()) {
    const { inicio, fim } = destaque;
    if (Number.isInteger(inicio) && Number.isInteger(fim) && inicio >= 0 && fim > inicio && fim <= match.match.length) {
      return <>{match.before}{match.match.slice(0, inicio)}<mark className="ink">{match.match.slice(inicio, fim)}</mark>{match.match.slice(fim)}{match.after}</>;
    }
  }
  if (unit) return <mark className="ink">{normalized}</mark>;
  return <>{match.before}<mark className="ink">{match.match}</mark>{match.after}</>;
}

function Unit({ node, citation, index = 0 }: { node: NormaNode; citation: Citation; index?: number }) {
  return <div className="unit" data-kind={node.kind} style={{ "--order": Math.min(index, 8) } as CSSProperties}>
    {node.text && <p><strong>{node.label}{node.kind === "inciso" ? " –" : node.kind === "alinea" ? ")" : node.kind === "artigo" || node.label === "Parágrafo único" ? "." : ""}</strong>{" "}
      <NodeText text={node.text} citation={citation} unit /></p>}
    {node.children.map((child, i) => <Unit key={i} node={child} citation={citation} index={i} />)}
  </div>;
}

function references(node: NormaNode): string[] {
  const explicit = node.text.match(/\b(?:arts?\.\s*\d+|LDB\b|(?:Lei|Decreto|Resolução)\s+(?:n[ºo°.]\s*)?\d[\d./-]*)/giu) ?? [];
  return [...explicit, ...node.children.flatMap(references)];
}

export function ArticleReader({ citation, sourceUrl }: { citation: Citation; sourceUrl?: string }) {
  const [reading, setReading] = useState<Reading>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { article, page } = reading ?? {};
  const notes = article ? [...new Set(references(article))] : [];
  const path = [citation.path, citation.artigo === undefined ? null : "Art. " + citation.artigo].filter(Boolean).join(" › ");
  const pdfUrl = sourceUrl ? new URL(sourceUrl) : null;
  if (pdfUrl) pdfUrl.hash = "page=" + citation.page;

  useEffect(() => {
    const controller = new AbortController();
    void readArticle(citation, controller.signal).then((data) => {
      if (!controller.signal.aborted) setReading(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Não foi possível carregar o contexto da fonte.");
    });
    return () => controller.abort();
  }, [citation, attempt]);

  return <article id="artigo-citado" tabIndex={-1} className="article-reader" aria-labelledby="reader-title">
    <header className="reader-header">
      <h3 id="reader-title" className="kicker">{path || "PÁGINA CITADA"}</h3>
      <p>{citation.docTitle}</p>
    </header>
    {error && <div role="alert" className="reader-status">{error} <button className="secondary" onClick={() => {
      setError("");
      setAttempt((value) => value + 1);
    }}>Tentar novamente</button></div>}
    {!reading && !error && <p role="status" className="reader-status">Abrindo a fonte…</p>}
    <div className="norma" data-loaded={!!reading}>
      {article ? <Unit node={article} citation={citation} /> : page ?
        <div className="page-text"><NodeText text={page.text} citation={citation} /></div> :
        <p><NodeText text={citation.snippet} citation={citation} unit /></p>}
    </div>
    {notes.length > 0 && <aside className="margin-note"><h4>Remissões no artigo</h4><ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul></aside>}
    <footer className="reader-footer">
      <span>{citation.label ?? "Trecho citado"} · p. {citation.page}</span>
      {pdfUrl && <a href={pdfUrl.href} target="_blank" rel="noreferrer">Abrir página no PDF ↗</a>}
    </footer>
  </article>;
}
