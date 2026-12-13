import type { Grant } from "./types";

export type Choice = {
  key: string;
  label: string;
  grants: Grant[];
  detail?: string;
  available?: boolean;
};
export type Draft = {
  sender: string;
  receiver: string;
  route: string;
  name: string;
  original: Grant[];
  options: Choice[];
  selected: string[];
};

export function diffSelection(row: Draft) {
  const before = new Set(row.original.map(g => g.id));
  const after = new Set(row.selected);
  const next: Grant[] = [];
  const changes: string[] = [];
  for (const option of row.options) {
    const selected = after.has(option.key);
    if (selected) next.push(...option.grants);
    if (selected !== option.grants.some(g => before.has(g.id))) {
      changes.push((selected ? "+ " : "− ") + option.label);
    }
  }
  return {row,changes,next};
}

export function toggleChoice(row: Draft, key: string) {
  const selected = new Set(row.selected);
  if (selected.has(key)) selected.delete(key);
  else selected.add(key);
  return {...row, selected:[...selected]};
}
