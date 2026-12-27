export default defineNuxtRouteMiddleware(async () => {
  const { profile, fetchProfile } = useProfile();

  // Don't mistake a failed request for a new user and send them to /start.
  if (!(await fetchProfile())) return abortNavigation(profileUnavailable());
  if (!profile.value) return navigateTo(signUpPage());
});
