// Helper for tests and benchmarks that changes a check state, as the user or a write by sync does.

/** The note with a new check state in every line that ends with the item ID. */
export function withState(markdown: string, itemId: string, state: string): string {
  return markdown
    .split('\n')
    .map((line) =>
      line.endsWith(` ^${itemId}`) ? line.replace(/\[.\]/u, () => `[${state}]`) : line,
    )
    .join('\n')
}
