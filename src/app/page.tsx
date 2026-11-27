"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AskResult, Citation } from "@/lib/answer";
import { splitAnswer, splitHighlight } from "@/lib/highlight";

type Document = { id: string; title: string; sourceUrl: string; pageCount: number };
type Page = { docTitle: string; page: number; text: string };

const shortTitles: Record<string, string> = {
  "lgpd-agentes-tratamento": "Agentes de tratamento e encarregado",
  "anpd-seguranca-atpp": "Segurança da informação para pequenos agentes",
  "ifb-odp-graduacao": "Regulamento de graduação",
};

const examples = [
  "O que é controladoria conjunta?",
  "Como devem ser feitas as cópias de segurança (backup)?",
  "Como funciona a reabertura de matrícula?",
];

async function readJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? "Não foi possível concluir a consulta.");
  return data as T;
}

function Highlight({ text, snippet }: { text: string; snippet: string }) {
  const mark = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const split = splitHighlight(text, snippet);

  useEffect(() => {
    const pane = scroll.current;
    const highlight = mark.current;
    if (!pane || !highlight) return;
    const center = () => {
      const box = highlight.getBoundingClientRect();
      pane.scrollTop += box.top - pane.getBoundingClientRect().top
        + (box.height - pane.clientHeight) / 2;
    };
    const resize = new ResizeObserver(center);
    center();
    resize.observe(pane);
    resize.observe(highlight.parentElement!);
    return () => resize.disconnect();
  }, [text, snippet]);

  return (
    <div className="page-window">
      <div className="page-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Texto da página">
        {!split && <p className="notice-inline">Não localizei o trecho exato nesta página.</p>}
        <p className="page-text">
          {split ? <>{split.before}<mark ref={mark}>{split.match}</mark>{split.after}</> : text}
        </p>
      </div>
    </div>
  );
}

export default function Home() {
  const [question, setQuestion] = useState("");
  const [documents, setDocuments] = useState<Document[]>();
  const [catalogError, setCatalogError] = useState(false);
  const [result, setResult] = useState<AskResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Citation>();
  const [drawer, setDrawer] = useState(false);
  const [page, setPage] = useState<Page>();
  const [pageError, setPageError] = useState("");
  const pageRequest = useRef<AbortController | null>(null);
  const citationTrigger = useRef<HTMLButtonElement | null>(null);
  const lastQuestion = useRef("");

  useEffect(() => {
    const controller = new AbortController();
    void readJson<{ documents: Document[] }>("/api/documents", { signal: controller.signal })
      .then(({ documents }) => setDocuments(documents))
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeReader(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function run(text: string) {
    setBusy(true);
    setError("");
    setResult(undefined);
    pageRequest.current?.abort();
    setSelected(undefined);
    setDrawer(false);
    setPage(undefined);
    lastQuestion.current = text;
    requestAnimationFrame(() => {
      const response = document.getElementById("resposta");
      if (response && response.getBoundingClientRect().top > window.innerHeight - 200) {
        response.scrollIntoView({ block: "start" });
      }
    });
    try {
      setResult(await readJson<AskResult>("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text }),
      }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha na consulta.");
    } finally {
      setBusy(false);
    }
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || question.trim().length < 3) return;
    void run(question);
  }

  async function openCitation(citation: Citation, trigger: HTMLButtonElement) {
    citationTrigger.current = trigger;
    pageRequest.current?.abort();
    const controller = new AbortController();
    pageRequest.current = controller;
    setSelected(citation);
    setDrawer(true);
    setPage(undefined);
    setPageError("");
    requestAnimationFrame(() => document.getElementById("reader-title")?.focus());
    try {
      const url = `/api/documents/${encodeURIComponent(citation.docId)}/pages/${citation.page}`;
      setPage(await readJson<Page>(url, { signal: controller.signal }));
    } catch (failure) {
      if (!controller.signal.aborted) setPageError(failure instanceof Error ? failure.message : "Falha ao abrir a página.");
    }
  }

  function closeReader() {
    setDrawer(false);
    citationTrigger.current?.focus();
  }

  function citationMarker(citation: Citation, index: number) {
    return (
      <button type="button" className="chip" aria-label={"Abrir citação " + (index + 1) + ", página " + citation.page} aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
        [{index + 1}]
      </button>
    );
  }

  function renderAnswer(result: AskResult) {
    return splitAnswer(result.answer).map((part, key) => {
      if (typeof part === "string") return part;
      const index = result.citations.findIndex(
        (c) => c.page === part.page && (!part.title || c.docTitle.includes(part.title) || part.title.includes(c.docTitle)),
      );
      if (index < 0) return <span key={key} className="chip-missing">[p. {part.page}]</span>;
      return <span key={key}>{citationMarker(result.citations[index]!, index)}</span>;
    });
  }

  const source = documents?.find(({ id }) => id === selected?.docId);
  const citations = result?.citations ?? [];
  const groups = Map.groupBy(citations, ({ docId }) => docId);
  // O formato extrativo já contém exatamente os trechos das citações.
  const extractive = citations.length > 0 && result?.answer === citations
    .map(({ snippet, docTitle, page }) => snippet + " [" + docTitle + ", p. " + page + "]")
    .join("\n\n");

  return (
    <main className="workspace">
      <a className="skip" href="#question">Pular para a consulta</a>
      <header className="masthead">
        <span className="wordmark"><span className="wordmark-icon" aria-hidden="true">[ ]</span> Doc Citável</span>
        <a className="link-block" href="#fontes">Fontes indexadas <span aria-hidden="true">↓</span></a>
      </header>
      <div className="intro-grid">
        <section id="consulta" className="intro" aria-labelledby="intro-title">
          <h1 id="intro-title">Encontre a<br />página certa.</h1>
          <p>Pergunte sobre os PDFs e confira o trecho original na página citada.</p>
          <form onSubmit={ask}>
            <label htmlFor="question">Sua pergunta</label>
            <textarea id="question" rows={2} maxLength={500} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="O que você quer encontrar nos documentos?" />
            <div className="form-actions">
              <button className="primary" type="submit" disabled={busy || question.trim().length < 3}>
                {busy ? "Consultando…" : "Consultar documentos"} <span aria-hidden="true">↗</span>
              </button>
            </div>
          </form>
          <div className="examples" role="group" aria-label="Perguntas de exemplo">
            <span className="section-label">Experimente</span>
            {examples.map((example) => <button type="button" className="example" key={example} onClick={() => { setQuestion(example); document.getElementById("question")?.focus(); }}><span aria-hidden="true">↳</span> {example}</button>)}
          </div>
        </section>
        <section id="fontes" className="sources" aria-labelledby="sources-title">
          <div className="sources-head">
            <h2 id="sources-title">Fontes indexadas</h2>
            {documents && <span className="mono">{documents.length} PDFs</span>}
          </div>
          {catalogError && <p role="alert">Não foi possível carregar as fontes.</p>}
          {!catalogError && !documents && <p role="status">Carregando fontes…</p>}
          {documents?.length === 0 && <p>Nenhum documento indexado.</p>}
          {documents && documents.length > 0 && <ul>{documents.map((item) => (
            <li key={item.id}>
              <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" title={item.title}>
                <span className="source-meta mono">{item.pageCount} páginas</span>
                <span>{shortTitles[item.id] ?? item.title}</span>
                <span className="source-arrow" aria-hidden="true">↗</span>
              </a>
            </li>
          ))}</ul>}
        </section>
      </div>
      <div className="desk">
        <section id="resposta" tabIndex={-1} className="result" aria-label="Resultado" aria-live="polite">
          {busy && <div role="status" className="skeleton"><span className="sr-only">Buscando nos documentos…</span><i /><i /><i /></div>}
          {error && (
            <div role="alert" className="notice error">
              <p>{error}</p>
              <button type="button" className="secondary" onClick={() => void run(lastQuestion.current)}>Tentar novamente</button>
            </div>
          )}
          {result && !result.grounded && (
            <div className="notice refusal">
              <h2>Não encontrei isso nos documentos</h2>
              <p>A busca cobre apenas três PDFs: dois guias da ANPD e o regulamento de graduação do IFB. Tente reformular com termos desses textos, como controlador, encarregado, backup ou matrícula.</p>
            </div>
          )}
          {result?.grounded && <>
            <span className="section-label">{extractive ? "Trechos encontrados" : "Resposta"}</span>
            <h2 className="result-title">{lastQuestion.current}</h2>
            {extractive ? <ol className="passages">
              {citations.map((citation, index) => (
                <li key={index}>
                  <blockquote>{citation.snippet}</blockquote>
                  {citationMarker(citation, index)}
                </li>
              ))}
            </ol> : <p className="answer">{renderAnswer(result)}</p>}
            {groups.size > 0 && <section className="citations" aria-labelledby="citations-title">
              <h3 id="citations-title" className="section-label">Páginas citadas</h3>
              <ul>
                {[...groups].map(([id, group]) => (
                  <li key={id}>
                    <span className="citation-title">{group[0]!.docTitle}</span>
                    <div className="page-chips">
                      {group.map((citation) => {
                        const index = citations.indexOf(citation);
                        return <button type="button" key={index} className="page-chip mono" aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
                          [{index + 1}] · p. {citation.page}
                        </button>;
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            </section>}
          </>}
        </section>
        {selected && drawer && <aside className="reader reader-open" aria-labelledby="reader-title">
          <div className="reader-head">
            <h2 id="reader-title" className="section-label" tabIndex={-1}>Leitura da fonte</h2>
            <button type="button" className="close-reader" onClick={closeReader}>Fechar leitura</button>
          </div>
          <div aria-live="polite">
            <div className="reader-document">
              <h3>{selected.docTitle}</h3>
              <p className="page-number mono"><span className="sr-only">Página </span>{selected.page}{source && <small> / {source.pageCount}</small>}</p>
            </div>
            {source && <progress className="page-position" value={selected.page} max={source.pageCount} aria-label="Posição da página no documento" />}
            {pageError && <p role="alert" className="notice error">{pageError}</p>}
            {!page && !pageError && <div role="status" className="skeleton"><span className="sr-only">Carregando página…</span><i /><i /><i /></div>}
            {page && <Highlight text={page.text} snippet={selected.snippet} />}
            <div className="reader-footer">
              <a className="back-to-answer link-block" href="#resposta" onClick={(event) => { event.preventDefault(); setDrawer(false); document.getElementById("resposta")?.focus(); }}>← Voltar à resposta</a>
              {source && <a className="link-block" href={source.sourceUrl} target="_blank" rel="noopener noreferrer">PDF oficial ↗</a>}
            </div>
          </div>
        </aside>}
      </div>
    </main>
  );
}
