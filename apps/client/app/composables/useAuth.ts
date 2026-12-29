interface AuthUser {
  id: number;
  email: string;
  oauthPhotoUrl: string;
  // Only for people who joined a class before filling in a profile.
  displayName: string | null;
}

const user = ref<AuthUser | null>(null);
const isCheckingAuth = ref(true);

export const useAuth = () => {
  const {
    public: { apiBase },
  } = useRuntimeConfig();
  const isAuthenticated = computed(() => !!user.value);

  const fetchUser = async () => {
    try {
      const data = await $fetch<{ user: AuthUser }>(`${apiBase}/auth/me`, {
        credentials: "include",
      });
      user.value = data.user;
    } catch {
      user.value = null;
    } finally {
      isCheckingAuth.value = false;
    }
  };

  const saveName = async (displayName: string) => {
    const saved = await $fetch<{ displayName: string }>(
      `${apiBase}/profile/name`,
      { method: "PUT", credentials: "include", body: { displayName } },
    );
    if (user.value) user.value.displayName = saved.displayName;
  };

  const loginWithGoogle = () => {
    window.location.href = `${apiBase}/auth/google`;
  };

  const loginWithGitHub = () => {
    window.location.href = `${apiBase}/auth/github`;
  };

  const logout = async () => {
    try {
      await $fetch(`${apiBase}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } finally {
      user.value = null;
      forgetAllPages();
      const { internalDisconnect } = useSocket();
      internalDisconnect();
    }
  };

  return {
    authUser: readonly(user),
    isCheckingAuth,
    isAuthenticated,
    fetchUser,
    saveName,
    logout,
    loginWithGoogle,
    loginWithGitHub,
  };
};
