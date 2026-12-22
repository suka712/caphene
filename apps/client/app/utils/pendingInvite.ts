// An invite link opened while signed out. Kept for this tab, so it survives the
// trip through Google/GitHub and onboarding; the internal layout picks it up.
const KEY = "pending-invite";

export const savePendingInvite = (code: string) =>
  sessionStorage.setItem(KEY, code);
export const getPendingInvite = () => sessionStorage.getItem(KEY);
export const clearPendingInvite = () => sessionStorage.removeItem(KEY);
