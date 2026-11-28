import { composeAnswer, type AskResult } from "./answer";
import { hybridSearch, type Candidate, type SearchOptions } from "./search";

export interface AskDetail extends AskResult {
  candidates: Candidate[];
}

export async function ask(question: string, scope: Pick<SearchOptions, "collection" | "sessionHash" | "mode"> = {}): Promise<AskDetail> {
  const candidates = await hybridSearch(question, scope);
  return { ...(await composeAnswer(question, candidates)), candidates };
}
