import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "Documento Citável",
  description: "Perguntas sobre PDFs públicos, com citação de página.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
