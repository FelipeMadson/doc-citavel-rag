"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { AskResult } from "@/lib/answer";
import { splitAnswer } from "@/lib/highlight";

import { ArticleReader } from "./article-reader";
const icons = {
  document: "M5 3h9l5 5v13H5z M14 3v5h5 M8 12h8 M8 16h8",
  down: "M12 4v15m-5-5 5 5 5-5",
  external: "M6 18 18 6M8 6h10v10",
  upload: "M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4",
  example: "M5 5v8h13m-5-5 5 5-5 5",
  back: "M19 12H5m5-5-5 5 5 5",
  next: "M5 12h14m-5-5 5 5-5 5",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function Elapsed() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - started) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="mono" aria-label="Tempo decorrido">{String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}</span>;
}

type Collection = "exemplos" | "minha";
type Document = { id: string; title: string; sourceUrl?: string | null; pageCount: number };
type Upload = Document & { chunkCount: number };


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

const initialQuestion = "Quantos dias letivos tem um semestre?";
const examples = [
  initialQuestion,
  "Em quantos dias úteis tenho que escolher uma das duas vagas quando o campus descobre a duplicidade?",
  "Quem pode pedir a reabertura de matrícula se o estudante for menor de idade?",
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

export default function Home() {
  const [question, setQuestion] = useState("");
  const [collection, setCollection] = useState<Collection>("exemplos");
  const [docId, setDocId] = useState("");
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
  const [active, setActive] = useState(0);
  const lastQuestion = useRef("");
  useEffect(() => {
    const controller = new AbortController();
    void readJson<{ documents: Document[] }>(`/api/documents?collection=${collection}`, { signal: controller.signal })
      .then(({ documents }) => setDocuments(documents))
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => {
      controller.abort();
    };
  }, [collection, catalogAttempt]);

  const canAsk = !busy && !mutation && (collection === "exemplos" || !!documents?.length);
  const canUpload = !busy && !mutation && !!documents && documents.length < 3;
  const selectedDocument = documents?.find(({ id }) => id === docId);
  const showExamples = collection === "exemplos" && (!docId || docId === "ifb-odp-graduacao");

  function clearAnswer() {
    setError("");
    setResult(undefined);
    setActive(0);
  }

  function chooseCollection(next: Collection) {
    if (next === collection || busy || mutation) return;
    clearAnswer();
    setQuestion("");
    setDocId("");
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
      setFileStatus(`PDF indexado: ${item.title}. ${item.pageCount} ${item.pageCount === 1 ? "página" : "páginas"} e ${item.chunkCount} ${item.chunkCount === 1 ? "trecho" : "trechos"}.`);
      requestAnimationFrame(() => {
        if (window.matchMedia("(max-width: 760px)").matches &&
            (document.activeElement === dropButton.current || document.activeElement === document.body)) {
          document.getElementById("question")?.focus();
        }
      });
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
      if (docId === item.id) setDocId("");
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

  async function run(text: string, scope = selectedDocument?.id ?? "") {
    if (!canAsk || text.trim().length < 3) return;
    setUploadError("");
    clearAnswer();
    setBusy(true);
    lastQuestion.current = text;
    requestAnimationFrame(() => {
      const response = document.getElementById("resposta");
      if (response && response.getBoundingClientRect().top > window.innerHeight * 0.55) {
        response.scrollIntoView({ block: "start" });
      }
    });
    try {
      setResult(await readJson<AskResult>("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: text, collection, docId: scope || undefined }),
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

  const citations = result?.citations ?? [];
  const citation = citations[active];
  const extractive = result?.mode === "extractive";
  const AI_NOTICE = "Resposta gerada por IA; confira os trechos citados.";
  // Um único anúncio por consulta, em região estável e invisível (aria-live), em vez de vários role="status" que montam e desmontam.
  const announcement = busy ? "Consulta em andamento."
    : !result ? ""
      : !result.grounded ? "Nenhum trecho sustenta uma resposta."
        : `Resposta encontrada com ${citations.length} ${citations.length === 1 ? "fonte" : "fontes"}.${result.mode === "llm" ? " " + AI_NOTICE : ""}`;

  function citationLink(index: number, prominent = false, showPage = false) {
    const item = citations[index];
    if (!item) return null;
    return <a href="#artigo-citado" className={prominent ? "citation-link citation-primary" : "citation-link"} onClick={(event) => {
      event.preventDefault();
      setActive(index);
      requestAnimationFrame(() => {
        const reader = document.getElementById("artigo-citado");
        reader?.focus({ preventScroll: true });
        reader?.scrollIntoView({ block: "start" });
      });
    }}>{item.label ? (prominent && item.label === "Art. " + item.artigo ? item.label + ", caput" : item.label) : "p. " + item.page}
      {item.label && showPage && <small> · p. {item.page}</small>}
    </a>;
  }

  return (
    <>
        <header className="masthead">
          <a className="skip" href="#question">Pular para a consulta</a>
          <a className="wordmark" href="/"><span aria-hidden="true">§</span> Doc Citável</a>
          <a className="catalog-link" href="#fontes">Documentos <Icon name="down" /></a>
          <fieldset disabled={busy || !!mutation} className="collection-picker">
            <legend className="sr-only">Onde buscar</legend>
            <label><input type="radio" name="collection" checked={collection === "exemplos"} onChange={() => chooseCollection("exemplos")} /><span>Acervo público</span></label>
            <label><input type="radio" name="collection" checked={collection === "minha"} onChange={() => chooseCollection("minha")} /><span>Meus PDFs</span></label>
          </fieldset>
        </header>
        <main>
          <div className="opening" data-upload-first={collection === "minha" && !documents?.length}>
            <section className="consultation">
              <h1>O que diz<br />a <em>norma?</em></h1>
              <p className="intro">Consulte regulamentos e confira o trecho que fundamenta a resposta.</p>
              <form onSubmit={ask}>
                {!!documents?.length && <div className="document-scope">
                  <label htmlFor="document-scope">Buscar em</label>
                  <select id="document-scope" value={docId} disabled={busy || !!mutation}
                    onChange={(event) => {
                      setDocId(event.target.value);
                      clearAnswer();
                    }}>
                    <option value="">Todos os documentos</option>
                    {documents.map(({ id, title }) => <option key={id} value={id}>{shortTitles[id] ?? title}</option>)}
                  </select>
                </div>}
                <label htmlFor="question">Sua pergunta</label>
                <textarea id="question" rows={2} maxLength={500} readOnly={busy} value={question}
                  placeholder={collection === "exemplos" ? "Ex.: " + initialQuestion : "O que você quer saber sobre seu PDF?"}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (!event.repeat) event.currentTarget.form?.requestSubmit();
                    }
                  }} />
                <div className="form-actions">
                  <small>{collection === "minha" && !documents?.length ? "Adicione um PDF para começar." : "Enter para consultar"}</small>
                  <button type="submit" className="primary" aria-disabled={!canAsk || question.trim().length < 3}>{busy ? "Consultando…" : "Consultar"} <Icon name="next" /></button>
                </div>
              </form>
              {showExamples && <section className="examples" aria-labelledby="examples-title">
                <h2 id="examples-title">Experimente com o regulamento do IFB</h2>
                {examples.map((example) => <button key={example} type="button" aria-disabled={!canAsk} onClick={() => {
                  if (canAsk) { setQuestion(example); void run(example); }
                }}>{example}<Icon name="next" /></button>)}
              </section>}
            </section>
            {collection === "exemplos" ? <aside className="sample">
              <div className="sample-inner">
                <p className="kicker">DO ACERVO <span>IFB · GRADUAÇÃO</span></p>
                <p className="sample-path">Capítulo II · Do regime acadêmico<br />Seção I · Do ano letivo</p>
                <blockquote><strong>Art. 17.</strong> O semestre letivo regular, independentemente do ano civil, terá no <mark>mínimo 100 dias letivos de trabalho acadêmico efetivo</mark>, excluído o tempo reservado aos exames finais, quando houver, conforme a LDB.</blockquote>
                <p className="sample-note"><span>§ 1º</span> Considera-se dia letivo aquele programado no calendário acadêmico para aula e/ou outras atividades pedagógicas.</p>
                <div className="sample-footer"><span>Exemplo ilustrativo</span><a href="https://ifb.edu.br/attachments/article/30164/NOVAodp.pdf#page=9" target="_blank" rel="noreferrer">p. 9 <Icon name="external" /></a></div>
              </div>
            </aside> : <section className="upload-panel" aria-labelledby="upload-title">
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
              <span className="pdf-drop-icon" data-reading={mutation === "upload"}><Icon name={mutation === "upload" ? "document" : "upload"} /></span>
              {mutation === "upload" ? <>
                <strong title={uploadingName}>1. Arquivo validado</strong>
                <span>2. Lendo e indexando · <Elapsed /></span>
              </> : <>
                <strong>{dragging ? "Solte para enviar" : documents?.length === 3 ? "Limite de 3 PDFs atingido" : "Escolher PDF"}</strong>
                {documents?.length !== 3 && <span>ou arraste o arquivo até aqui</span>}
              </>}
            </button>
            <p id="upload-limits">Até 10 MB e 150 páginas por PDF. Limite de 3 PDFs por sessão.</p>
            <p id="upload-retention"><strong>Os arquivos são apagados em 24 horas.</strong> Evite enviar PDFs com dados pessoais.</p>
            <div role="status" aria-live="polite" className="upload-status">
              {mutation === "upload" ? "PDFs longos podem levar de 15 s a 2 min." : fileStatus}
            </div>
            {uploadError && <p role="alert" className="notice error">{uploadError}</p>}

            </section>}
          </div>
          <section id="resposta" className="result" aria-label="Resultado" tabIndex={-1}>
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
            {busy && <div className="loading"><p className="kicker">CONSULTA EM ANDAMENTO</p><h2>{lastQuestion.current}</h2><p>{selectedDocument ? `Buscando em ${shortTitles[selectedDocument.id] ?? selectedDocument.title}…` : "Buscando trechos na coleção selecionada…"}</p></div>}
            {error && <div role="alert" className="notice error"><h2>A consulta falhou</h2><p>{error}</p><button className="secondary" onClick={() => void run(lastQuestion.current)}>Tentar novamente</button></div>}
            {result && !result.grounded && <div className="refusal" data-examples={showExamples && !selectedDocument}>
              <div>
                <p className="kicker">SEM FUNDAMENTO LOCALIZADO</p>
                <h2>Nenhum trecho sustenta uma resposta.</h2>
                <dl><div><dt>Pergunta consultada</dt><dd>{lastQuestion.current}</dd></div>
                <div><dt>Onde buscamos</dt><dd>
                  {selectedDocument
                    ? shortTitles[selectedDocument.id] ?? selectedDocument.title
                    : documents?.map(({ id, title }) => shortTitles[id] ?? title).join(" · ") || (collection === "exemplos" ? "Acervo público" : "Meus PDFs")}
                  {showExamples && !selectedDocument && documents?.some(({ id }) => id === "ifb-odp-graduacao") &&
                    <small className="coverage">105 artigos indexados no regulamento do IFB</small>}
                </dd></div></dl>
                <div className="refusal-actions">
                  {selectedDocument && <button type="button" className="primary" onClick={() => {
                    const previousQuestion = lastQuestion.current;
                    setDocId("");
                    setQuestion(previousQuestion);
                    document.getElementById("resposta")?.focus({ preventScroll: true });
                    void run(previousQuestion, "");
                  }}>Buscar em todos os documentos <Icon name="next" /></button>}
                  <button className="secondary" onClick={() => document.getElementById("question")?.focus()}>Reformular pergunta <Icon name="back" /></button>
                </div>
              </div>
              {showExamples && !selectedDocument && <section className="examples refusal-examples" aria-labelledby="refusal-examples">
                <h3 id="refusal-examples">O regulamento do IFB responde</h3>
                {examples.map((example) => <button key={example} type="button" onClick={() => {
                  setQuestion(example);
                  void run(example);
                }}>{example}<Icon name="next" /></button>)}
              </section>}
            </div>}
            {result?.grounded && citation && <div className="result-spread">
              <section className="finding">
                <p className="kicker">{extractive ? (active === 0 ? "FUNDAMENTO LOCALIZADO" : "FONTE CONSULTADA") : "RESPOSTA"}</p>
                <h2>{lastQuestion.current}</h2>
                <div className="verdict">{citationLink(active, true)}</div>
                {citation.path && <p className="finding-path">{citation.path}</p>}
                {!extractive && <p className="generated-answer">{splitAnswer(result.answer).map((part, key) => typeof part === "string" ? part :
                    <span key={key}>{citationLink(citations.findIndex((item) => item.page === part.page &&
                      (!part.title || item.docTitle.includes(part.title) || part.title.includes(item.docTitle)))) ?? ("[p. " + part.page + "]")}</span>)}</p>}
                {result.mode === "llm" && <p className="ai-notice">{AI_NOTICE}</p>}
                <button className="secondary" onClick={() => document.getElementById("question")?.focus()}>Nova consulta <Icon name="back" /></button>
                {citations.length > 1 && <section className="related-sources" aria-labelledby="related-title">
                  <h3 id="related-title">Também consultados</h3>
                  <ul className="other-citations">
                    {citations.map((_, index) => index !== active && <li key={index}>{citationLink(index, false, true)}</li>)}
                  </ul>
                </section>}
              </section>
              <ArticleReader key={active} citation={citation} sourceUrl={httpUrl(documents?.find(({ id }) => id === citation.docId)?.sourceUrl)} />
            </div>}
          </section>
          <section id="fontes" className="sources" aria-labelledby={"sources-title-" + collection}>
          <div className="sources-head">
            <h2 id={"sources-title-" + collection}>{collection === "exemplos" ? "Documentos de exemplo" : "Meus documentos"}</h2>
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
                <span className="source-arrow"><Icon name="external" /></span>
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
        </main>
    </>
  );
}
