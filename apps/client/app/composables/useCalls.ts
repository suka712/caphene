export type CallKind = "class" | "match";

const callsEnabled = ref(false);
let check: Promise<void> | null = null;

export const useCalls = () => {
  const {
    public: { apiBase },
  } = useRuntimeConfig();

  // Calls stay hidden unless the server says it has somewhere to run them.
  const checkCalls = () =>
    (check ??= $fetch<{ enabled: boolean }>(`${apiBase}/calls`, {
      credentials: "include",
    })
      .then(({ enabled }) => {
        callsEnabled.value = enabled;
      })
      .catch(() => {
        check = null; // ask again next time
      }));

  const getPeopleInCall = async (kind: CallKind, id: number) => {
    const { people } = await $fetch<{
      people: { userId: number; name: string }[];
    }>(`${apiBase}/calls/${kind}/${id}`, { credentials: "include" });
    return people;
  };

  return { callsEnabled: readonly(callsEnabled), checkCalls, getPeopleInCall };
};
