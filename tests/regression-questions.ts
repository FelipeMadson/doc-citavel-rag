export interface RegressionQuestion {
  question: string;
  /** Resposta esperada: documento e páginas aceitas. Ausente = deve dar grounded=false. */
  expected?: { docId: string; pages: number[] };
}

/** Páginas são índices do PDF (1 = primeira página do arquivo). */
export const REGRESSION_QUESTIONS: RegressionQuestion[] = [
  { question: "O que é controladoria conjunta?", expected: { docId: "lgpd-agentes-tratamento", pages: [13, 14] } },
  { question: "O que é o encarregado pelo tratamento de dados pessoais?", expected: { docId: "lgpd-agentes-tratamento", pages: [22] } },
  { question: "Qual é a definição legal de operador?", expected: { docId: "lgpd-agentes-tratamento", pages: [16] } },
  { question: "O que é controle de acesso em segurança da informação?", expected: { docId: "anpd-seguranca-atpp", pages: [11] } },
  { question: "Como devem ser feitas as cópias de segurança (backup)?", expected: { docId: "anpd-seguranca-atpp", pages: [15] } },
  { question: "Como funciona o trancamento de matrícula em componentes curriculares?", expected: { docId: "ifb-odp-graduacao", pages: [13] } },
  { question: "Como funciona a reabertura de matrícula?", expected: { docId: "ifb-odp-graduacao", pages: [14] } },
  { question: "Qual é a capital da França?" },
  { question: "Como fazer bolo de chocolate?" },
  { question: "Quem ganhou a Copa do Mundo de 2022?" },
];
