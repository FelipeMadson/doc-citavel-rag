"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AskResult, Citation } from "@/lib/answer";
import { splitAnswer, splitHighlight } from "@/lib/highlight";

type Document = { id: string; title: string; sourceUrl: string; pageCount: number };
type Page = { docTitle: string; page: number; text: string };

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
  const split = splitHighlight(text, snippet);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    mark.current?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [text, snippet]);

  if (!split) {
    return (
      <>
        <p className="notice-inline">Não localizei o trecho exato nesta página; leia o texto completo abaixo.</p>
        <p className="page-text" tabIndex={0}>{text}</p>
      </>
    );
  }
  return (
    <p className="page-text" tabIndex={0}>
      {split.before}<mark ref={mark}>{split.match}</mark>{split.after}
    </p>
  );
}

export default function Home() {
  const [question, setQuestion] = useState("");
  const [documents, setDocuments] = useState<Document[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [result, setResult] = useState<AskResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Citation>();
  const [drawer, setDrawer] = useState(false);
  const [page, setPage] = useState<Page>();
  const [pageError, setPageError] = useState("");
  const pageRequest = useRef<AbortController | null>(null);
  const citationButtons = useRef<(HTMLButtonElement | null)[]>([]);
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

  async function openCitation(citation: Citation) {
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
    const index = result?.citations.findIndex((item) => item === selected) ?? -1;
    citationButtons.current[index]?.focus();
  }

  function renderAnswer(result: AskResult) {
    return splitAnswer(result.answer).map((part, key) => {
      if (typeof part === "string") return part;
      const index = result.citations.findIndex(
        (c) => c.page === part.page && (!part.title || c.docTitle.includes(part.title) || part.title.includes(c.docTitle)),
      );
      if (index < 0) return <span key={key} className="chip-missing">[p. {part.page}]</span>;
      return (
        <button type="button" key={key} className="chip" aria-label={`Abrir citação ${index + 1}, página ${part.page}`} onClick={() => void openCitation(result.citations[index]!)}>
          [{index + 1}]
        </button>
      );
    });
  }

  const source = documents.find(({ id }) => id === selected?.docId);

  return (
    <main className="workspace">
      <a className="skip" href="#consulta">Pular para a consulta</a>
      <header className="masthead"><span className="wordmark">Doc Citável</span><a className="link-block" href="#fontes">Fontes indexadas</a></header>
      <section className="intro">
        <h1>Encontre a página certa.</h1>
        <p>Consulte guias da ANPD e o regulamento de graduação do IFB. Abra as citações para conferir a fonte.</p>
      </section>
      <div className="desk">
        <section id="consulta" aria-label="Consulta">
          <form onSubmit={ask}>
            <label htmlFor="question">Sua pergunta</label>
            <textarea id="question" rows={3} maxLength={500} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="O que você quer encontrar nos documentos?" />
            <button className="primary" type="submit" disabled={busy || question.trim().length < 3}>Consultar documentos</button>
          </form>
          <div className="examples" role="group" aria-label="Perguntas de exemplo">
            {examples.map((example) => <button type="button" className="pill" key={example} onClick={() => { setQuestion(example); document.getElementById("question")?.focus(); }}>{example}</button>)}
          </div>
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
              <h2>Resposta</h2>
              <p className="answer">{renderAnswer(result)}</p>
              {result.citations.length > 0 && <ol className="citations">
                {result.citations.map((citation, index) => (
                  <li key={index}><button type="button" ref={(node) => { citationButtons.current[index] = node; }} aria-pressed={selected === citation} onClick={() => void openCitation(citation)}>
                    <span className="cite-meta"><span className="mono">{index + 1}</span> Página <span className="mono">{citation.page}</span>{selected === citation ? " | Lendo" : ""}</span><strong>{citation.docTitle}</strong><span className="citation-preview">{citation.snippet}</span>
                  </button></li>
                ))}
              </ol>}
            </>}
          </section>
        </section>
        <aside className={`reader${selected && drawer ? " reader-open" : ""}`} aria-labelledby="reader-title">
          <div className="reader-head">
            <h2 id="reader-title" tabIndex={-1}>Leitura da fonte</h2>
            {selected && drawer && <button type="button" className="close-reader" onClick={closeReader}>Fechar leitura</button>}
          </div>
          <div aria-live="polite">
            {!selected && <>
              <p>Selecione uma citação para abrir o texto da página. Documentos disponíveis:</p>
              <ul className="reader-docs">
                {documents.map((item) => <li key={item.id}><strong>{item.title}</strong> <span className="mono">{item.pageCount} p.</span></li>)}
              </ul>
            </>}
            {selected && <>
              <p className="page-number mono">Página {selected.page}{source ? ` de ${source.pageCount}` : ""}</p>
              <h3>{selected.docTitle}</h3>
              {source && <a className="link-block" href={source.sourceUrl} target="_blank" rel="noopener noreferrer">Abrir o PDF oficial</a>}
              {pageError && <p role="alert" className="notice error">{pageError}</p>}
              {!page && !pageError && <div role="status" className="skeleton"><span className="sr-only">Carregando página…</span><i /><i /><i /></div>}
              {page && <Highlight text={page.text} snippet={selected.snippet} />}
              <a className="back-to-answer link-block" href="#resposta" onClick={() => { setDrawer(false); document.getElementById("resposta")?.focus(); }}>Voltar &agrave; resposta</a>
            </>}
          </div>
        </aside>
      </div>
      <section id="fontes" className="sources">
        <h2>Fontes indexadas</h2>
        {catalogError && <p role="alert" className="notice error">Não foi possível carregar as fontes.</p>}
        {!catalogError && documents.length === 0 && <p role="status">Carregando fontes…</p>}
        <ul>{documents.map((item) => <li key={item.id}><a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{item.title}</a> <span className="mono">{item.pageCount} páginas</span></li>)}</ul>
      </section>
    </main>
  );
}
