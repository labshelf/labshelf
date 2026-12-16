// Names the code cells of an item, so a run addresses one cell and never another.
// CONTRACT: documents/contracts/qmd-items.md#outputs

/**
 * The name each cell answers to, given the labels of every cell in order: its label, else `cell-<n>` with n its 1-based position, or the next
 * number no other cell has. INVARIANT: names are unique among unlabelled cells and never equal another cell's label, or a run of a cell
 * inserted above `cell-1` would be written into that one.
 */
export function assignCellNames(labels: readonly (string | undefined)[]): string[] {
  const taken = new Set(labels.filter((label) => label !== undefined && label !== ""));
  return labels.map((label, index) => {
    if (label !== undefined && label !== "") { return label; }
    let n = index + 1;
    while (taken.has(`cell-${n}`)) { n += 1; }
    taken.add(`cell-${n}`);
    return `cell-${n}`;
  });
}
