"use client";

import { startTransition, useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, LazyMotion, MotionConfig, useDragControls, useIsPresent, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import type { AskResult, Citation } from "@/lib/answer";
import { formatExcerpt, splitAnswer, splitHighlight } from "@/lib/highlight";

const easeOut = [0.16, 1, 0.3, 1] as const;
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

function ReaderBadge({ index, origin }: { index: number; origin: DOMRect | undefined }) {
  const badge = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const target = badge.current;
    if (!target || !origin) return;
    const destination = target.getBoundingClientRect();
    const x = origin.left + origin.width / 2 - destination.left - destination.width / 2;
    const y = origin.top + origin.height / 2 - destination.top - destination.height / 2;
    const animation = target.animate([
      { transform: "translate3d(" + x + "px, " + y + "px, 0)", opacity: 0.65 },
      { transform: "translate3d(0, 0, 0)", opacity: 1 },
    ], { duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" });
    return () => animation.cancel();
  }, [index, origin]);

  return <span ref={badge} className="reader-citation">[{index + 1}]</span>;
}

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

function paintInk(layer: HTMLSpanElement, highlight: HTMLElement, delay?: number, stagger = 0) {
  const paragraph = layer.parentElement!;
  const origin = paragraph.getBoundingClientRect();
  const width = paragraph.offsetWidth;
  const scale = origin.width / width || 1;
  const lines = Array.from(highlight.getClientRects(), (bounds, index) => {
    const line = document.createElement("i");
    line.style.left = (bounds.left - origin.left) / scale + "px";
    line.style.top = (bounds.top - origin.top) / scale + "px";
    line.style.width = bounds.width / scale + "px";
    line.style.height = bounds.height / scale + "px";
    if (delay !== undefined) {
      line.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
        duration: 380, delay: delay + index * stagger, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "both",
      });
    }
    return line;
  });
  layer.replaceChildren(...lines);
  paragraph.toggleAttribute("data-ink", lines.length > 0);
  return { lines: lines.length, width };
}

function ReaderPreview({ hidden }: { hidden: boolean }) {
  const panel = useRef<HTMLElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const page = useRef<HTMLSpanElement>(null);
  const excerpt = useRef<HTMLElement>(null);
  const ink = useRef<HTMLSpanElement>(null);
  const animations = useRef<Animation[]>([]);
  const inkTimer = useRef<number>(0);
  const paintedWidth = useRef<number>(0);

  function play(delay = 0) {
    const frame = panel.current;
    const pill = badge.current;
    const counter = page.current;
    const layer = ink.current;
    const highlight = excerpt.current;
    if (!frame || !pill || !counter || !layer || !highlight || frame.hidden ||
      !matchMedia("(min-width: 1024px)").matches) return;

    for (const animation of animations.current) animation.cancel();
    window.clearTimeout(inkTimer.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      animations.current = [frame.animate([{ opacity: 0.7 }, { opacity: 1 }], 140)];
      return;
    }

    animations.current = [
      pill.animate([
        { opacity: 0, transform: "translateY(-12px) scale(.9)" },
        { opacity: 1, transform: "translateY(2px) scale(1.06)", offset: 0.62 },
        { opacity: 1, transform: "translateY(0) scale(1)" },
      ], { duration: 320, delay, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "both" }),
      counter.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 365, fill: "both" }),
    ];
    inkTimer.current = window.setTimeout(() => {
      const painted = paintInk(layer, highlight, 0, 75);
      paintedWidth.current = painted.width;
      animations.current.push(counter.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 160, delay: 380 + 75 * Math.max(0, painted.lines - 1), fill: "both",
      }));
    }, delay + 180);
  }

  useEffect(() => {
    const frame = panel.current;
    const layer = ink.current;
    const highlight = excerpt.current;
    const paragraph = layer?.parentElement;
    if (!frame || !layer || !highlight || !paragraph) return;
    let disposed = false;
    let entranceFinished = false;
    let initialFrame = 0;

    const begin = () => {
      if (entranceFinished) return;
      entranceFinished = true;
      void document.fonts.ready.then(() => {
        if (!disposed) initialFrame = requestAnimationFrame(() => play(0));
      });
    };
    const afterEntrance = (event: AnimationEvent) => {
      if (event.target === frame && (event.animationName === "desk-arrival" || event.animationName === "appear")) begin();
    };
    frame.addEventListener("animationend", afterEntrance);
    // A hidratação pode terminar depois do animationend.
    const fallback = window.setTimeout(begin, 640);

    const resize = new ResizeObserver(([entry]) => {
      if (!paintedWidth.current || !paragraph.hasAttribute("data-ink")) return;
      const width = Math.round(entry?.contentRect.width ?? 0);
      if (width && Math.abs(width - paintedWidth.current) > 1) paintedWidth.current = paintInk(layer, highlight).width;
    });
    resize.observe(paragraph);

    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const clear = () => {
      window.clearTimeout(inkTimer.current);
      for (const animation of animations.current) animation.cancel();
      paragraph.removeAttribute("data-ink");
      layer.replaceChildren();
      paintedWidth.current = 0;
    };
    preference.addEventListener("change", clear);
    return () => {
      disposed = true;
      cancelAnimationFrame(initialFrame);
      window.clearTimeout(fallback);
      resize.disconnect();
      frame.removeEventListener("animationend", afterEntrance);
      preference.removeEventListener("change", clear);
      clear();
    };
  }, []);

  return (
    <figure ref={panel} className="reader-preview arrival" hidden={hidden} aria-labelledby="preview-title"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") play(); }}>
      <div className="preview-heading">
        <span>Exemplo de citação</span>
        <span className="mono preview-citation"><span className="reader-citation" ref={badge}>[1]</span><span ref={page}>p. 14</span></span>
      </div>
      <div className="preview-paper">
        <h2 id="preview-title">Guia de Agentes de Tratamento e Encarregado</h2>
        <p className="page-text preview-excerpt">
          Cabe, contudo, frisar, que a <mark ref={excerpt}>identificação da controladoria conjunta será contextual e apenas o caso concreto permitirá identificar</mark> em que casos a controladoria conjunta foi estabelecida.
          <span ref={ink} className="highlight-ink" aria-hidden="true" />
        </p>
      </div>
      <figcaption>
        <span>ANPD · 2ª versão, abril de 2022</span>
        <button className="secondary preview-replay" type="button" onClick={() => play()}>Rever grifo</button>
      </figcaption>
    </figure>
  );
}

function Highlight({ text, snippet, reduced }: { text: string; snippet: string; reduced: boolean }) {
  const mark = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLSpanElement>(null);
  const present = useIsPresent();
  const split = splitHighlight(text, snippet);

  useEffect(() => {
    const pane = scroll.current;
    const highlight = mark.current;
    if (!pane || !highlight) return;
    pane.style.setProperty("--reader-edge", pane.clientHeight / 2 + "px");
    const box = highlight.getBoundingClientRect();
    const viewport = pane.getBoundingClientRect();
    const scale = viewport.height / pane.offsetHeight || 1;
    const desired = pane.scrollTop + (box.top - viewport.top + box.height / 2) / scale
      - pane.clientHeight / 2;
    const target = Math.max(0, Math.min(desired, pane.scrollHeight - pane.clientHeight));
    const start = reduced ? target : Math.max(0, target - 64);
    pane.scrollTop = start;
    if (start === target) return;
    const started = performance.now();
    let frame: number;
    function glide(now: number) {
      const t = Math.min(1, (now - started) / 240);
      pane!.scrollTop = start + (target - start) * (1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(glide);
    }
    const cancel = () => cancelAnimationFrame(frame);
    const interactions = ["wheel", "pointerdown", "keydown"] as const;
    for (const event of interactions) pane.addEventListener(event, cancel, { passive: true });
    frame = requestAnimationFrame(glide);
    return () => {
      cancel();
      for (const event of interactions) pane.removeEventListener(event, cancel);
    };
  }, [text, snippet, reduced]);

  useEffect(() => {
    const layer = ink.current;
    const highlight = mark.current;
    const paragraph = layer?.parentElement;
    if (!layer || !highlight || !paragraph || reduced) return;
    const paint = (animate: boolean) => paintInk(layer, highlight, animate ? 140 : undefined);
    let width = paragraph.offsetWidth;
    paint(true);
    const resize = new ResizeObserver(() => {
      if (paragraph.offsetWidth !== width) {
        width = paragraph.offsetWidth;
        paint(false);
      }
    });
    resize.observe(paragraph);
    return () => {
      resize.disconnect();
      paragraph.removeAttribute("data-ink");
      layer.replaceChildren();
    };
  }, [text, snippet, reduced]);

  return (
    <div className="page-window" inert={!present}>
      <div className="page-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Texto da página">
        {!split && <p className="notice-inline">Não localizei o trecho exato nesta página.</p>}
        <p className="page-text">
          {split ? <>{split.before}<mark ref={mark}>{split.match}</mark>{split.after}</> : text}
          <span aria-hidden="true" className="highlight-ink" ref={ink} />
        </p>
      </div>
    </div>
  );
}

function CollectionPanel({ children, kind, reduced, headingId, ref }: {
  children: React.ReactNode; kind: "sources" | "upload"; reduced: boolean; headingId: string; ref?: React.Ref<HTMLElement>;
}) {
  const present = useIsPresent();
  return <m.section ref={ref}
    className={kind === "sources" ? "sources" : "upload-panel"}
    aria-labelledby={headingId}
    inert={!present}
    initial={{ opacity: 0, y: reduced ? 0 : 4 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: reduced ? 0.12 : 0.18, ease: easeOut }}
    exit={{ opacity: 0, transition: { duration: 0.12 } }}>
    {children}
  </m.section>;
}

export default function Home() {
  const reduced = useReducedMotion() ?? false;
  const dragControls = useDragControls();
  const [activeTrigger, setActiveTrigger] = useState<{ index: number }>();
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
  const [pageDirection, setPageDirection] = useState(0);
  const [citationOrigin, setCitationOrigin] = useState<DOMRect>();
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
    const viewport = matchMedia("(width < 1024px)");
    const sync = () => setMobile(viewport.matches);
    sync();
    viewport.addEventListener("change", sync);
    return () => viewport.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (drawer) reader.current?.querySelector<HTMLElement>("#reader-title")?.focus({ preventScroll: true });
  }, [drawer, selected]);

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

  const canAsk = !busy && !mutation && (collection === "exemplos" || !!documents?.length);
  const canUpload = !busy && !mutation && !!documents && documents.length < 3;

  function clearAnswer() {
    setActiveTrigger(undefined);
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
      setFileStatus(`3. PDF indexado. ${item.pageCount} ${item.pageCount === 1 ? "página" : "páginas"} e ${item.chunkCount} ${item.chunkCount === 1 ? "trecho" : "trechos"}.`);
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
    const fromAnswer = !reader.current?.contains(trigger);
    const origin = fromAnswer && !reduced && !mobile ? trigger.getBoundingClientRect() : undefined;
    if (fromAnswer) citationTrigger.current = trigger;

    pageRequest.current?.abort();
    const controller = new AbortController();
    pageRequest.current = controller;
    startTransition(() => {
      setCitationOrigin(origin);
      setPageDirection(drawer && selected ? Math.sign(citation.page - selected.page) : 0);
      setActiveTrigger(undefined);
      setSelected(citation);
      setDrawer(true);
      setPage(undefined);
      setPageError("");
    });
    try {
      const url = `/api/documents/${encodeURIComponent(citation.docId)}/pages/${citation.page}`;
      const nextPage = await readJson<Page>(url, { signal: controller.signal });
      if (!controller.signal.aborted) startTransition(() => setPage(nextPage));
    } catch (failure) {
      if (!controller.signal.aborted) {
        startTransition(() => setPageError(failure instanceof Error ? failure.message : "Falha ao abrir a página."));
      }
    }
  }

  function closeReader() {
    pageRequest.current?.abort();
    setDrawer(false);
    requestAnimationFrame(() => citationTrigger.current?.focus({ preventScroll: true }));
  }

  function citationMarker(citation: Citation, index: number) {
    return (
      <button type="button" className="chip" data-linked={activeTrigger?.index === index}
        onMouseEnter={() => setActiveTrigger({ index })}
        onMouseLeave={(event) => { if (document.activeElement !== event.currentTarget) setActiveTrigger(undefined); }}
        onFocus={() => setActiveTrigger({ index })}
        onBlur={() => setActiveTrigger(undefined)} aria-label={"Abrir citação " + (index + 1) + ", página " + citation.page} aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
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
        <span className="wordmark"><span className="wordmark-icon"><Icon name="document" /></span> Doc Citável</span>
        <a className="link-block" href="#fontes">Documentos <Icon name="down" /></a>
      </header>
    <main className="workspace">
      <div inert={modal}>
      <div className="intro-grid">
        <section id="consulta" className="intro" aria-labelledby="intro-title">
          <h1 id="intro-title" className="arrival">Pergunte aos documentos e confira a página</h1>
          <p className="arrival">Consulte regulamentos de exemplo ou envie seu PDF. Cada resposta indica de onde veio.</p>
          <fieldset className="collection-picker arrival" data-collection={collection} disabled={busy || !!mutation}>
            <legend>Onde buscar</legend>
            <div>
              <label><input type="radio" name="collection" checked={collection === "exemplos"} onChange={() => chooseCollection("exemplos")} /><span><b>Exemplos</b></span></label>
              <label><input type="radio" name="collection" checked={collection === "minha"} onChange={() => chooseCollection("minha")} /><span><b>Meus PDFs</b></span></label>
            </div>
          </fieldset>
          <form className="query-form arrival" onSubmit={ask}>
            <label htmlFor="question">Sua pergunta</label>
            <textarea id="question" rows={2} readOnly={busy} maxLength={500} value={question}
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
              <button className="primary" type="submit" aria-busy={busy} aria-disabled={!canAsk || question.trim().length < 3}>
                {busy ? "Consultando…" : "Consultar"} <Icon name="next" />
              </button>
            </div>
          </form>
          <div className="examples arrival" inert={collection !== "exemplos"} role="group" aria-label="Perguntas de exemplo">
            <span className="section-label">Experimente com exemplos</span>
            {examples.map(({ label, question }) => <button type="button" className="example" key={question} aria-disabled={!canAsk} onClick={() => { if (canAsk) { setQuestion(question); void run(question); } }}><Icon name="example" /> {label}</button>)}
          </div>
        </section>
        <ReaderPreview hidden={collection !== "exemplos"} />
        <AnimatePresence initial={false} mode="popLayout">
        {collection === "minha" && (
          <CollectionPanel key="upload" kind="upload" reduced={reduced} headingId="upload-title">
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
          </CollectionPanel>
        )}
        </AnimatePresence>
      </div>
      <div id="fontes" className="sources-slot">
      <AnimatePresence initial={false}>
      <CollectionPanel key={collection} kind="sources" reduced={reduced} headingId={"sources-title-" + collection}>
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
          {documents && documents.length > 0 && <ul><AnimatePresence>{documents.map((item, index) => (
            <m.li key={item.id} initial={{ opacity: 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: reduced ? 0.14 : 0.16 } }} transition={{ duration: reduced ? 0.14 : 0.22, delay: reduced ? 0 : index * 0.03, ease: easeOut }}>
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
            </m.li>
          ))}</AnimatePresence></ul>}
      </CollectionPanel>
      </AnimatePresence>
      </div>
      </div>
      <div className="desk">
        <section id="resposta" tabIndex={-1} className="result" ref={resultPane} inert={modal} aria-label="Resultado" aria-live="polite">
          <AnimatePresence mode="popLayout">
            {busy && <m.div key="asking" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.15 }} role="status" className="skeleton"><span className="loading-label">Consultando a coleção… {pageCount ? <small>{pageCount} páginas disponíveis</small> : null}</span><i /><i /><i /></m.div>}
          </AnimatePresence>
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
            <span className="section-label">{extractive ? "Trechos encontrados" : "Resposta"} · {citations.length} {citations.length === 1 ? "citação" : "citações"}</span>
            <div className="result-heading">
              <h2 className="result-title mode-enter">{lastQuestion.current}</h2>
              <button type="button" className="secondary" onClick={() => document.getElementById("question")?.focus()}>Nova pergunta</button>
            </div>
            {extractive ? <ol className={"passages" + (mobile ? " passages-together" : "")}>
              {citations.map((citation, index) => (
                <m.li key={index} data-current={drawer && selected === citation} initial={mobile ? false : { opacity: 0, y: reduced ? 0 : 6 }} animate={mobile ? undefined : { opacity: 1, y: 0 }} transition={{ duration: reduced ? 0.14 : 0.24, delay: reduced ? 0 : Math.min(0.16, index * 0.04), ease: easeOut }}>
                  <blockquote>{formatExcerpt(citation.snippet)}</blockquote>
                  {citationMarker(citation, index)}
                </m.li>
              ))}
            </ol> : <m.p className="answer" initial={{ opacity: 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }}>{renderAnswer(result)}</m.p>}
            {groups.size > 0 && <section className="citations mode-enter" aria-labelledby="citations-title">
              <h3 id="citations-title" className="section-label">Páginas citadas</h3>
              <ul>
                {[...groups].map(([id, group]) => (
                  <li key={id}>
                    <span className="citation-title">{group[0]!.docTitle}</span>
                    <div className="page-chips">
                      {group.map((citation) => {
                        const index = citations.indexOf(citation);
                        return <button type="button" key={index} data-linked={activeTrigger?.index === index} className="page-chip mono"
                          onMouseEnter={() => setActiveTrigger({ index })}
                          onMouseLeave={(event) => { if (document.activeElement !== event.currentTarget) setActiveTrigger(undefined); }}
                          onFocus={() => setActiveTrigger({ index })}
                          onBlur={() => setActiveTrigger(undefined)} aria-pressed={selected === citation && drawer} onClick={(event) => void openCitation(citation, event.currentTarget)}>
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
        <AnimatePresence>
          {modal && <m.div key="backdrop" className="reader-backdrop" aria-hidden="true" onClick={closeReader}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0.15 : 0.24 }}
            exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.18 } }} />}
        </AnimatePresence>
        <AnimatePresence>
        {selected && drawer && <m.aside key="reader" ref={reader} className="reader reader-open" role={modal ? "dialog" : undefined} aria-modal={modal || undefined} aria-labelledby="reader-title"
          initial={reduced ? { opacity: 0 } : mobile ? { y: "100%" } : { opacity: 0, x: 14, scale: 0.99 }}
          animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0.1 } } : mobile
            ? { y: "100%", transition: { duration: 0.22 } }
            : { opacity: 0, x: 10, scale: 0.99, transition: { duration: 0.18 } }}
          transition={{ duration: reduced ? 0.14 : mobile ? 0.34 : 0.28, ease: mobile ? [0.32, 0.72, 0, 1] : easeOut }}
          drag={mobile && !reduced ? "y" : false} dragControls={dragControls} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.45 }}
          onDragEnd={(_, info) => { if (info.offset.y > 70 || (info.offset.y > 20 && info.velocity.y > 500)) closeReader(); }}>
          <div className="drawer-handle" aria-hidden="true" onPointerDown={(event) => dragControls.start(event)} />
          <div className="reader-head">
            <h2 id="reader-title" className="section-label" tabIndex={-1}>Leitura da fonte</h2>
            <button type="button" className="close-reader" onClick={closeReader}>Fechar leitura</button>
          </div>
          <div className="reader-body">
            <div className="reader-document">
              <h3>{selected.docTitle}</h3>
              <p className="page-number mono">
                <ReaderBadge index={selectedIndex} origin={!reduced && !mobile ? citationOrigin : undefined} />
                <span>p. {selected.page}{source && ` / ${source.pageCount}`}</span>
              </p>
            </div>
            {source && <progress className="page-position" value={selected.page} max={source.pageCount} aria-label="Posição da página no documento" />}
            <div className="reader-content" aria-busy={!page && !pageError}>
              {pageError && <div role="alert" className="notice error">
                <p>{pageError}</p>
                <button type="button" className="secondary" onClick={(event) => void openCitation(selected, event.currentTarget)}>Tentar novamente</button>
              </div>}
              {!page && !pageError && <div role="status" className="skeleton"><span className="sr-only">Carregando página…</span><i /><i /><i /><i /><i /></div>}
              <AnimatePresence initial={false}>
                {page && <m.div key={selected.docId + ":" + selected.page + ":" + selected.snippet}
                  className="reader-page-layer" initial={{ opacity: 0, y: reduced ? 0 : pageDirection * 6 }}
                  animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0.12 : 0.18, ease: easeOut }}
                  exit={{ opacity: 0, transition: { duration: reduced ? 0.12 : 0.18 } }}>
                  <Highlight text={page.text} snippet={selected.snippet} reduced={reduced} />
                </m.div>}
              </AnimatePresence>
            </div>
            <div className="reader-footer">
              <div className="reader-navigation" aria-label="Navegação entre citações">
                <button className="secondary" type="button" aria-label="Citação anterior" disabled={selectedIndex <= 0}
                  onClick={(event) => void openCitation(citations[selectedIndex - 1]!, event.currentTarget)}><Icon name="back" /></button>
                <button className="secondary" type="button" aria-label="Próxima citação" disabled={selectedIndex >= citations.length - 1}
                  onClick={(event) => void openCitation(citations[selectedIndex + 1]!, event.currentTarget)}><Icon name="next" /></button>
              </div>
              {officialUrl && <a className="link-block" href={officialUrl} target="_blank" rel="noopener noreferrer">PDF oficial <Icon name="external" /></a>}
            </div>
          </div>
        </m.aside>}
        </AnimatePresence>
      </div>
    </main>
      </MotionConfig>
    </LazyMotion>
  );
}
