// Combines the messages on screen with a freshly loaded newest page, both oldest
// first. If the two don't meet there may be a gap, so the list restarts at the
// new page and older messages can be loaded again from there.
export const mergeLatest = <T extends { id: number }>(
  known: T[],
  latest: T[],
): { messages: T[]; restarted: boolean } => {
  const oldest = latest[0];
  if (!oldest) return { messages: known, restarted: known.length === 0 };

  const restarted = !known.some((m) => m.id === oldest.id);
  const loaded = new Set(latest.map((m) => m.id));
  const rest = known.filter(
    (m) => !loaded.has(m.id) && (!restarted || m.id > oldest.id),
  );
  return {
    messages: [...rest, ...latest].sort((a, b) => a.id - b.id),
    restarted,
  };
};
