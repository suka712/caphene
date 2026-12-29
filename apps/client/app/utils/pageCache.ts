// When each page's data was loaded. Someone who goes back to a page soon after
// sees the same data again, without another request.
const loadedAt = new Map<string, number>();

export const loadPage = async <T>(
  key: string,
  load: () => Promise<T>,
): Promise<T> => {
  // Set before the request, so that forgetting the page while its data is on
  // the way still counts.
  loadedAt.set(key, Date.now());
  try {
    return await load();
  } catch (e) {
    loadedAt.delete(key);
    throw e;
  }
};

export const isFresh = (key: string, keepMs: number) => {
  const at = loadedAt.get(key);
  return at !== undefined && Date.now() - at < keepMs;
};

// The next visit loads it again. A page that's open keeps what it shows.
export const forgetPage = (key: string) => {
  loadedAt.delete(key);
};

export const forgetAllPages = () => {
  loadedAt.clear();
};

// Changed from many places: a new match, a message sent or received.
export const CHAT_LIST = "chat-matches";
