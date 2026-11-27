import * as m from "motion/react-m";

export function EvidenceStack({ titles, reduced }: { titles: readonly string[]; reduced: boolean }) {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="art-grid" />
      {titles.map((title, index) => (
        <div className={"art-sheet sheet-" + index} key={title}>
          <span className="art-file">PDF</span>
          <strong>{title}</strong>
          <div className="art-rule" />
          <div className="art-line" />
          <div className={index === 2 ? "art-line art-highlight" : "art-line"} />
          <div className="art-line" />
          <div className="art-line short" />
        </div>
      ))}
      <svg className="art-wire" viewBox="0 0 400 300" fill="none">
        <m.path d="M240 182 C286 191 306 113 355 123" stroke="currentColor" strokeWidth="1.5"
          initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9 }} />
        <circle cx="240" cy="182" r="3" fill="currentColor" />
      </svg>
      <span className="art-citation">[1]</span>
    </div>
  );
}
