"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { LazyMotion, MotionConfig, useDragControls, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { EvidenceStack } from "@/components/evidence-stack";
import type { AskResult, Citation } from "@/lib/answer";
import { formatExcerpt, splitAnswer, splitHighlight } from "@/lib/highlight";

type Collection = "exemplos" | "minha";
type Document = { id: string; title: string; sourceUrl?: string | null; pageCount: number };
type Upload = Document & { chunkCount: number };
type Page = { docTitle: string; page: number; text: string };

const shortTitles: Record<string, string> = {
  "lgpd-agentes-tratamento": "Agentes de tratamento e encarregado",
  "anpd-seguranca-atpp": "Segurança da informação para pequenos agentes",
  "ifb-odp-graduacao": "Regulamento de graduação",
};

function httpUrl(value?: string | null) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const loadMotion = () => import("@/components/motion-features").then(({ default: features }) => features);
const examples = [
  { label: "Controladoria conjunta", question: "O que é controladoria conjunta?" },
  { label: "Cópias de segurança", question: "Como devem ser feitas as cópias de segurança (backup)?" },
  { label: "Reabertura de matrícula", question: "Como funciona a reabertura de matrícula?" },
];

async function readJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = data?.error;
    throw new Error((typeof error === "string" ? error : error?.message) ?? "Não foi possível concluir a solicitação.");
  }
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
  const reduced = useReducedMotion() ?? false;
  const dragControls = useDragControls();
  const [wire, setWire] = useState<{ index: number; path: string }>();
  const [activeTrigger, setActiveTrigger] = useState<{ index: number; button: HTMLButtonElement }>();
  const resultPane = useRef<HTMLElement>(null);
  const [question, setQuestion] = useState("");
  const [collection, setCollection] = useState<Collection>("exemplos");
  const [documents, setDocuments] = useState<Document[]>();
  const [catalogError, setCatalogError] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [mutation, setMutation] = useState<string>();
  const [uploadError, setUploadError] = useState("");
  const [fileStatus, setFileStatus] = useState("");
  const [uploadingName, setUploadingName] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dropButton = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<AskResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Citation>();
  const [drawer, setDrawer] = useState(false);
  const [mobile, setMobile] = useState(false);
  const reader = useRef<HTMLElement>(null);
  const modal = drawer && mobile;
  const [page, setPage] = useState<Page>();
  const [pageError, setPageError] = useState("");
  const pageRequest = useRef<AbortController | null>(null);
  const citationTrigger = useRef<HTMLButtonElement | null>(null);
  const lastQuestion = useRef("");

  useEffect(() => {
    const controller = new AbortController();
    void readJson<{ documents: Document[] }>(`/api/documents?collection=${collection}`, { signal: controller.signal })
      .then(({ documents }) => setDocuments(documents))
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [collection, catalogAttempt]);

  useEffect(() => {
    const viewport = matchMedia("(max-width: 859px)");
    const sync = () => setMobile(viewport.matches);
    sync();
    viewport.addEventListener("change", sync);
    return () => viewport.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeReader();
        return;
      }
      if (event.key !== "Tab" || !modal) return;
      const controls = reader.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], [tabindex='0']");
      const first = controls?.[0];
      const last = controls?.[controls.length - 1];
      const current = document.activeElement;
      if (event.shiftKey ? current === first || current?.id === "reader-title" : current === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer, modal]);

  useEffect(() => {
    if (!activeTrigger) return;
    const update = () => {
      const pane = resultPane.current;
      const target = pane?.querySelector("[data-source-index=\"" + activeTrigger.index + "\"]");
      if (!pane || !target) return;
      const origin = pane.getBoundingClientRect();
      const from = activeTrigger.button.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const x = from.right - origin.left;
      const y = from.top + from.height / 2 - origin.top;
      const endX = to.right - origin.left;
      const endY = to.top + to.height / 2 - origin.top;
      const bend = Math.max(x, endX) + 10;
      setWire({ index: activeTrigger.index, path: "M " + x + " " + y + " C " + bend + " " + y + ", " + bend + " " + endY + ", " + endX + " " + endY });
    };
    update();
    const resize = new ResizeObserver(update);
    if (resultPane.current) resize.observe(resultPane.current);
    window.addEventListener("resize", update);
    return () => { resize.disconnect(); window.removeEventListener("resize", update); };
  }, [activeTrigger]);

  const canAsk = !busy && !mutation && (collection === "exemplos" || !!documents?.length);
  const canUpload = !busy && !mutation && !!documents && documents.length < 3;

  function clearAnswer() {
    setActiveTrigger(undefined);
    setWire(undefined);
    setError("");
    setResult(undefined);
    pageRequest.current?.abort();
    setSelected(undefined);
    setDrawer(false);
    setPage(undefined);
  }

  function chooseCollection(next: Collection) {
    if (next === collection || busy || mutation) return;
    clearAnswer();
    setQuestion("");
    setDocuments(undefined);
    setCatalogError(false);
    setUploadError("");
    setFileStatus("");
    setDragging(false);
    setCollection(next);
  }

  async function uploadFile(files: FileList | null) {
    setUploadError("");
    setDragging(false);
    if (!canUpload || !files?.length) return;
    const file = files[0]!;
    setFileStatus("");
    if (files.length > 1 || !/\.pdf$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
      setUploadError("Escolha um PDF por vez, com até 10 MB.");
      return;
    }
    setUploadingName(file.name);
    setMutation("upload");
    try {
      const body = new FormData();
      body.append("file", file);
      const item = await readJson<Upload>("/api/documents", { method: "POST", body });
      setDocuments((current) => [...(current ?? []), item]);
      setFileStatus(`PDF indexado. ${item.pageCount} ${item.pageCount === 1 ? "página" : "páginas"} e ${item.chunkCount} ${item.chunkCount === 1 ? "trecho" : "trechos"}.`);
    } catch (failure) {
      setUploadError(failure instanceof Error ? failure.message : "Falha ao enviar o PDF.");
    } finally {
      setUploadingName("");
      setMutation(undefined);
    }
  }

  async function removeDocument(item: Document, button: HTMLButtonElement) {
    if (busy || mutation) return;
    setUploadError("");
    setFileStatus("");
    setMutation(item.id);
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        throw new Error((typeof error === "string" ? error : error?.message) ?? "Falha ao remover o PDF.");
      }
      setDocuments((current) => current?.filter(({ id }) => id !== item.id));
      clearAnswer();
      setFileStatus("PDF removido.");
      if (document.activeElement === button || document.activeElement === document.body) {
        requestAnimationFrame(() => dropButton.current?.focus());
      }
    } catch (failure) {
      setUploadError(failure instanceof Error ? failure.message : "Falha ao remover o PDF.");
    } finally {
      setMutation(undefined);
    }
  }

  async function run(text: string) {
    setUploadError("");
    if (!canAsk || text.trim().length < 3) return;
    clearAnswer();
    setBusy(true);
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
        body: JSON.stringify({ question: text, collection }),
      }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Falha na consulta.");
    } finally {
      setBusy(false);
    }
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(question);
  }

  async function openCitation(citation: Citation, trigger: HTMLButtonElement) {
    citationTrigger.current = trigger;
    setActiveTrigger(undefined);
    pageRequest.current?.abort();
    const controller = new AbortController();
    pageRequest.current = controller;
    setSelected(citation);
    setDrawer(true);
    setPage(undefined);
    setPageError("");
    requestAnimationFrame(() => {
      resultPane.current?.scrollIntoView({ block: "start" });
      document.getElementById("reader-title")?.focus({ preventScroll: true });
    });
    try {
      const url = `/api/documents/${encodeURIComponent(citation.docId)}/pages/${citation.page}`;
      setPage(await readJson<Page>(url, { signal: controller.signal }));
    } catch (failure) {
      if (!controller.signal.aborted) setPageError(failure instanceof Error ? failure.message : "Falha ao abrir a página.");
    }
  }

  function closeReader() {
    pageRequest.current?.abort();
    setDrawer(false);
    requestAnimationFrame(() => citationTrigger.current?.focus());
  }

  function citationMarker(citation: Citation, index: number) {
    return (
      <button type="button" className="chip"
        onMouseEnter={(event) => setActiveTrigger({ index, button: event.currentTarget })}
        onMouseLeave={(event) => { if (document.activeElement !== event.currentTarget) setActiveTrigger(undefined); }}
        onFocus={(event) => setActiveTrigger({ index, button: event.currentTarget })}
        onBlur={() => setActiveTrigger(undefined)} aria-label={"Abrir citação " + (index + 1) + ", página " + citation.page} aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
        [{index + 1}]
        {!reduced && <m.span className="citation-morph" layoutId={"citation-" + index} aria-hidden="true" />}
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
  const officialUrl = httpUrl(source?.sourceUrl);
  const citations = result?.citations ?? [];
  const pageCount = documents?.reduce((total, item) => total + item.pageCount, 0);
  const selectedIndex = selected ? citations.indexOf(selected) : -1;
  const groups = Map.groupBy(citations, ({ docId }) => docId);
  // O formato extrativo já contém exatamente os trechos das citações.
  const extractive = citations.length > 0 && result?.answer === citations
    .map(({ snippet, docTitle, page }) => snippet + " [" + docTitle + ", p. " + page + "]")
    .join("\n\n");

  return (
    <LazyMotion features={loadMotion} strict>
      <MotionConfig reducedMotion="user">
      <header className="masthead" inert={modal}>
        <a className="skip" href="#question">Pular para a consulta</a>
        <span className="wordmark"><span className="wordmark-icon" aria-hidden="true">[ ]</span> Doc Citável</span>
        <a className="link-block" href="#fontes">Documentos{documents && ` (${documents.length})`} <span aria-hidden="true">↓</span></a>
      </header>
    <main className="workspace">
      <div inert={modal}>
      <div className="intro-grid" data-needs-upload={collection === "minha" && !documents?.length}>
        <section id="consulta" className="intro" aria-labelledby="intro-title">
          <h1 id="intro-title">Pergunte ao seu regulamento. <em>Confira a página.</em></h1>
          <p>Envie o PDF com as regras da sua instituição ou experimente com exemplos. Cada resposta cita a página de onde veio.</p>
          <fieldset className="collection-picker" disabled={busy || !!mutation}>
            <legend>Onde buscar</legend>
            <div>
              <label><input type="radio" name="collection" checked={collection === "exemplos"} onChange={() => chooseCollection("exemplos")} /><span>Exemplos</span></label>
              <label><input type="radio" name="collection" checked={collection === "minha"} onChange={() => chooseCollection("minha")} /><span>Enviar meu PDF</span></label>
            </div>
          </fieldset>
          <form className="query-form" onSubmit={ask}>
            <label htmlFor="question">Sua pergunta</label>
            <textarea id="question" rows={2} maxLength={500} value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!event.repeat && canAsk && question.trim().length >= 3) event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={collection === "exemplos" ? "O que você quer encontrar nos exemplos?" : "O que você quer saber sobre seus documentos?"}
              aria-describedby="question-hint" />
            <div className="form-actions">
              <p className="form-hint" id="question-hint">{collection === "minha" && !documents?.length ? "Adicione um PDF para consultar." : "Enter envia · Shift+Enter quebra a linha"}</p>
              <button className="primary" type="submit" disabled={!canAsk || question.trim().length < 3}>
                {busy ? "Consultando…" : "Consultar documentos"} <span aria-hidden="true">↗</span>
              </button>
            </div>
          </form>
          {collection === "exemplos" && <div className="examples" role="group" aria-label="Perguntas de exemplo">
            <span className="section-label">Experimente com exemplos</span>
            {examples.map(({ label, question }) => <button type="button" className="example" key={question} aria-disabled={!canAsk} onClick={() => { if (canAsk) { setQuestion(question); void run(question); } }}><span aria-hidden="true">↳</span> {label}</button>)}
          </div>}
        </section>
        {collection === "exemplos" ? <EvidenceStack titles={Object.values(shortTitles)} reduced={reduced} /> : (
          <section className="upload-panel" aria-labelledby="upload-title">
            <h2 id="upload-title">Adicionar regulamento</h2>
            <input ref={fileInput} type="file" accept=".pdf,application/pdf" hidden onChange={(event) => {
              void uploadFile(event.currentTarget.files);
              event.currentTarget.value = "";
            }} />
            <button ref={dropButton} type="button" className="pdf-drop" data-dragging={dragging}
              aria-describedby="upload-limits upload-retention" aria-disabled={!canUpload}
              onClick={() => { if (canUpload) fileInput.current?.click(); }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = canUpload ? "copy" : "none";
                if (canUpload) setDragging(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
              }}
              onDrop={(event) => { event.preventDefault(); void uploadFile(event.dataTransfer.files); }}>
              <span className="pdf-drop-icon" aria-hidden="true">{mutation === "upload" ? <span className="upload-spinner" /> : "↑"}</span>
              <strong>{mutation === "upload" ? `Indexando "${uploadingName}"…` : dragging ? "Solte para enviar" : documents?.length === 3 ? "Limite de 3 PDFs atingido" : "Escolher PDF"}</strong>
              {mutation !== "upload" && documents?.length !== 3 && <span>ou arraste o arquivo até aqui</span>}
            </button>
            <p id="upload-limits">Até 10 MB e 150 páginas por PDF. Limite de 3 PDFs por sessão.</p>
            <p id="upload-retention"><strong>Os arquivos são apagados em 24 horas.</strong> Evite enviar PDFs com dados pessoais.</p>
            <div role="status" aria-live="polite" className="upload-status">
              {mutation === "upload" ? "Lendo páginas… PDFs longos podem levar de 15 s a 2 min." : fileStatus}
            </div>
            {uploadError && <p role="alert" className="notice error">{uploadError}</p>}
          </section>
        )}
      </div>
      <section id="fontes" className="sources" aria-labelledby="sources-title">
          <div className="sources-head">
            <h2 id="sources-title">{collection === "exemplos" ? "Documentos de exemplo" : "Meus documentos"}</h2>
            {documents && <span className="mono">{documents.length} {documents.length === 1 ? "PDF" : "PDFs"}</span>}
          </div>
          {catalogError && <div>
            <p role="alert">Não foi possível carregar os documentos.</p>
            <button type="button" className="secondary" onClick={() => { setCatalogError(false); setCatalogAttempt((value) => value + 1); }}>Tentar carregar novamente</button>
          </div>}
          {!catalogError && !documents && <p role="status">Carregando fontes…</p>}
          {documents?.length === 0 && <p>{collection === "minha" ? "Você ainda não adicionou documentos." : "Nenhum exemplo disponível."}</p>}
          {documents && documents.length > 0 && <ul>{documents.map((item) => (
            <li key={item.id}>
              {collection === "exemplos" ? <a href={httpUrl(item.sourceUrl)} target="_blank" rel="noopener noreferrer" title={item.title}>
                <span className="source-meta mono">{item.pageCount} páginas</span>
                <span>{shortTitles[item.id] ?? item.title}</span>
                <span className="source-arrow" aria-hidden="true">↗</span>
              </a> : <div className="private-document">
                <span className="source-meta mono">{item.pageCount} {item.pageCount === 1 ? "página" : "páginas"}</span>
                <span>{item.title}</span>
                <button type="button" className="secondary" aria-label={`Remover ${item.title}`} aria-disabled={busy || !!mutation} onClick={(event) => void removeDocument(item, event.currentTarget)}>
                  {mutation === item.id ? "Removendo…" : "Remover"}
                </button>
              </div>}
            </li>
          ))}</ul>}
      </section>
      </div>
      <div className={"desk" + (drawer ? " desk-reading" : "")}>
        <section id="resposta" tabIndex={-1} className="result" ref={resultPane} inert={modal} aria-label="Resultado" aria-live="polite">
          {busy && <div role="status" className="skeleton"><span className="loading-label">Consultando a coleção… {pageCount ? <small>{pageCount} páginas disponíveis</small> : null}</span><i /><i /><i /></div>}
          {error && (
            <div role="alert" className="notice error">
              <p>{error}</p>
              <button type="button" className="secondary" onClick={() => void run(lastQuestion.current)}>Tentar novamente</button>
            </div>
          )}
          {result && !result.grounded && (
            <div className="notice refusal">
              <h2>Não encontrei isso nos documentos</h2>
              <p>Tente reformular a pergunta com termos que aparecem nos PDFs da coleção selecionada.</p>
            </div>
          )}
          {result?.grounded && <>
            <span className="section-label">{extractive ? "Trechos encontrados" : "Resposta"}</span>
            <h2 className="result-title">{lastQuestion.current}</h2>
            {extractive ? <ol className="passages">
              {citations.map((citation, index) => (
                <m.li key={index} data-current={drawer && selected === citation} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, delay: reduced ? 0 : index * 0.055 }}>
                  <blockquote>{formatExcerpt(citation.snippet)}</blockquote>
                  {citationMarker(citation, index)}
                </m.li>
              ))}
            </ol> : <m.p className="answer" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{renderAnswer(result)}</m.p>}
            {groups.size > 0 && <section className="citations" aria-labelledby="citations-title">
              <h3 id="citations-title" className="section-label">Páginas citadas</h3>
              <ul>
                {[...groups].map(([id, group]) => (
                  <li key={id}>
                    <span className="citation-title">{group[0]!.docTitle}</span>
                    <div className="page-chips">
                      {group.map((citation) => {
                        const index = citations.indexOf(citation);
                        return <button type="button" key={index} data-source-index={index} data-linked={activeTrigger?.index === index} className="page-chip mono" aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
                          [{index + 1}] · p. {citation.page}
                        </button>;
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            </section>}
            {activeTrigger && wire?.index === activeTrigger.index && <svg className="citation-wire" aria-hidden="true"><m.path key={wire.index} d={wire.path} fill="none" stroke="currentColor" strokeWidth="1.5" initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.22 }} /></svg>}
          </>}
        </section>
        {modal && <div className="reader-backdrop" aria-hidden="true" onClick={closeReader} />}
        {selected && drawer && <m.aside ref={reader} className="reader reader-open" role={modal ? "dialog" : undefined} aria-modal={modal || undefined} aria-labelledby="reader-title"
          initial={reduced ? false : { opacity: 0, y: 16, rotate: 0.8 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.22 }}
          drag="y" dragControls={dragControls} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.45 }}
          onDragEnd={(_, info) => { if (info.offset.y > 70 || (info.offset.y > 20 && info.velocity.y > 500)) closeReader(); }}>
          <div className="drawer-handle" aria-hidden="true" onPointerDown={(event) => dragControls.start(event)} />
          <div className="reader-head">
            <h2 id="reader-title" className="section-label" tabIndex={-1}>Leitura da fonte</h2>
            <button type="button" className="close-reader" onClick={closeReader}>Fechar leitura</button>
          </div>
          <div aria-live="polite">
            <div className="reader-document">
              <h3>{selected.docTitle}</h3>
              <m.p className="page-number mono" layoutId={!reduced ? "citation-" + selectedIndex : undefined}><span className="sr-only">Página </span>{selected.page}{source && <small> / {source.pageCount}</small>}</m.p>
            </div>
            {source && <progress className="page-position" value={selected.page} max={source.pageCount} aria-label="Posição da página no documento" />}
            {pageError && <p role="alert" className="notice error">{pageError}</p>}
            {!page && !pageError && <div role="status" className="skeleton"><span className="sr-only">Carregando página…</span><i /><i /><i /></div>}
            {page && <Highlight key={selected.docId + ":" + selected.page + ":" + selected.snippet} text={page.text} snippet={selected.snippet} />}
            <div className="reader-footer">
              <button type="button" className="back-to-answer link-block" onClick={closeReader}>← Voltar à resposta</button>
              {officialUrl && <a className="link-block" href={officialUrl} target="_blank" rel="noopener noreferrer">PDF oficial ↗</a>}
            </div>
          </div>
        </m.aside>}
      </div>
    </main>
      </MotionConfig>
    </LazyMotion>
  );
}
