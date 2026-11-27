import { composeAnswer, type AskResult } from "./answer";
import { hybridSearch, type Candidate } from "./search";

export interface AskDetail extends AskResult {
  candidates: Candidate[];
}

export async function ask(question: string): Promise<AskDetail> {
  const candidates = await hybridSearch(question);
  return { ...(await composeAnswer(question, candidates)), candidates };
}
