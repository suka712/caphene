// For classes and calls, which show people by name. A profile has one too.
export default defineNuxtRouteMiddleware(async () => {
  const { profile, fetchProfile } = useProfile();
  const { authUser } = useAuth();

  if (!(await fetchProfile())) return abortNavigation(profileUnavailable());
  if (!profile.value && !authUser.value?.displayName) {
    return navigateTo(signUpPage());
  }
});
