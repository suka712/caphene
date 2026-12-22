export default defineNuxtRouteMiddleware((to) => {
  if (import.meta.client) savePendingInvite(String(to.params.code));
});
