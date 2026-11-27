export interface Ranked {
  id: number;
}

export interface Fused {
  id: number;
  rrf: number;
  /** Posição (1-based) em cada lista de entrada; 0 quando ausente. */
  ranks: number[];
}

/** Reciprocal Rank Fusion: score(d) = Σ 1 / (k + rank_i(d)), com ranks começando em 1. */
export function reciprocalRankFusion(lists: Ranked[][], k = 60): Fused[] {
  const acc = new Map<number, Fused>();
  lists.forEach((list, listIndex) => {
    list.forEach((item, index) => {
      const rank = index + 1;
      const entry = acc.get(item.id) ?? { id: item.id, rrf: 0, ranks: lists.map(() => 0) };
      entry.rrf += 1 / (k + rank);
      entry.ranks[listIndex] = rank;
      acc.set(item.id, entry);
    });
  });
  return [...acc.values()].sort((a, b) => b.rrf - a.rrf || a.id - b.id);
}
