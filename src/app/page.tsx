"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AskResult, Citation } from "@/lib/answer";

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
  const flat = text.replace(/\s+/g, " ").trim();
  const excerpt = snippet.replace(/…$/, "").trim();
  const needles = [excerpt, ...(excerpt.match(/[^.!?;]+[.!?;]+|[^.!?;]+$/g) ?? [])];
  for (const segment of needles) {
    const needle = segment.trim();
    if (needle.length < 16) continue;
    const start = flat.indexOf(needle);
    if (start >= 0) {
      return <p className="page-text" tabIndex={0}>{flat.slice(0, start)}<mark>{flat.slice(start, start + needle.length)}</mark>{flat.slice(start + needle.length)}</p>;
    }
  }
  return <p className="page-text" tabIndex={0}>{text}</p>;
}

export default function Home() {
  const [question, setQuestion] = useState("");
  const [documents, setDocuments] = useState<Document[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [result, setResult] = useState<AskResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Citation>();
  const [page, setPage] = useState<Page>();
  const [pageError, setPageError] = useState("");
  const reader = useRef<HTMLElement>(null);
  const pageRequest = useRef<AbortController | null>(null);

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

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || question.trim().length < 3) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    pageRequest.current?.abort();
    setSelected(undefined);
    setPage(undefined);
    try {
      setResult(await readJson<AskResult>("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha na consulta.");
    } finally {
      setBusy(false);
    }
  }

  async function openCitation(citation: Citation) {
    pageRequest.current?.abort();
    const controller = new AbortController();
    pageRequest.current = controller;
    setSelected(citation);
    setPage(undefined);
    setPageError("");
    reader.current?.focus();
    try {
      const url = `/api/documents/${encodeURIComponent(citation.docId)}/pages/${citation.page}`;
      setPage(await readJson<Page>(url, { signal: controller.signal }));
    } catch (failure) {
      if (!controller.signal.aborted) setPageError(failure instanceof Error ? failure.message : "Falha ao abrir a página.");
    }
  }

  const source = documents.find(({ id }) => id === selected?.docId);

  return (
    <main className="workspace">
      <header className="masthead"><span className="wordmark">Doc Citável</span><a href="#fontes">Fontes indexadas</a></header>
      <section className="intro">
        <h1>Encontre a página certa.</h1>
        <p>Consulte guias da ANPD e o regulamento de graduação do IFB. Abra as citações para conferir a fonte.</p>
      </section>
      <div className="desk">
        <section aria-label="Consulta">
          <form onSubmit={ask}>
            <label htmlFor="question">Sua pergunta</label>
            <textarea id="question" rows={3} maxLength={500} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="O que você quer encontrar nos documentos?" />
            <button className="primary" type="submit" disabled={busy || question.trim().length < 3}>Consultar documentos</button>
          </form>
          <details className="examples" key={result ? "answered" : "initial"} open={!result}>
            <summary>Perguntas de exemplo</summary>
            {examples.map((example) => <button type="button" key={example} onClick={() => { setQuestion(example); document.getElementById("question")?.focus(); }}>{example}</button>)}
          </details>
          <section id="resposta" tabIndex={-1} className="result" aria-label="Resultado" aria-live="polite">
            {busy && <p role="status">Buscando nos documentos…</p>}
            {error && <p role="alert">{error}</p>}
            {result && <>
              <h2>Resposta</h2>
              <p className="answer">{result.answer}</p>
              {result.citations.length > 0 && <ol className="citations">
                {result.citations.map((citation, index) => (
                  <li key={index}><button type="button" aria-pressed={selected === citation} onClick={() => void openCitation(citation)}>
                    <span>{index + 1}. P&aacute;gina {citation.page}{selected === citation ? " | Lendo" : ""}</span><strong>{citation.docTitle}</strong><span className="citation-preview">{citation.snippet}</span>
                  </button></li>
                ))}
              </ol>}
            </>}
          </section>
        </section>
        <aside className="reader" ref={reader} tabIndex={-1} aria-labelledby="reader-title">
          <h2 id="reader-title">Leitura da fonte</h2>
          <div aria-live="polite">
            {!selected && <p>Selecione uma citação para abrir o texto da página.</p>}
            {selected && <>
              <p className="page-number">Página {selected.page}{source ? ` de ${source.pageCount}` : ""}</p>
              <h3>{selected.docTitle}</h3>
              {source && <a href={source.sourceUrl} target="_blank" rel="noreferrer">Abrir o PDF oficial</a>}
              {pageError && <p role="alert">{pageError}</p>}
              {!page && !pageError && <p role="status">Carregando página…</p>}
              {page && <Highlight text={page.text} snippet={selected.snippet} />}
              <a className="back-to-answer" href="#resposta" onClick={() => document.getElementById("resposta")?.focus()}>Voltar &agrave; resposta</a>
            </>}
          </div>
        </aside>
      </div>
      <section id="fontes" className="sources">
        <h2>Fontes indexadas</h2>
        {catalogError && <p role="alert">Não foi possível carregar as fontes.</p>}
        {!catalogError && documents.length === 0 && <p role="status">Carregando fontes…</p>}
        <ul>{documents.map((item) => <li key={item.id}><a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.title}</a> <span>{item.pageCount} páginas</span></li>)}</ul>
      </section>
    </main>
  );
}
