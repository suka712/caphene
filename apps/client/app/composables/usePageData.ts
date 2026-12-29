// useAsyncData for a page that people keep going back to. By default Nuxt throws
// the data away when they leave; this keeps it for `keepMs`. Call forgetPage()
// when something changes it sooner.
export const usePageData = <T>(
  key: string,
  keepMs: number,
  load: () => Promise<T>,
  { deep = false } = {},
) =>
  useAsyncData(key, () => loadPage(key, load), {
    lazy: true,
    deep,
    getCachedData: (_key, nuxtApp, { cause }) =>
      cause === "initial" && isFresh(key, keepMs)
        ? (nuxtApp.payload.data[key] as T | undefined)
        : undefined,
  });
