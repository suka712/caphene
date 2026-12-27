export const profileUnavailable = () =>
  createError({
    statusCode: 503,
    statusMessage: "We couldn't load your profile",
    message: "Check your connection, then refresh the page.",
    fatal: true,
  });

// Someone who came through an invite only needs a name, and the invite page
// asks for that. Everyone else fills in a profile.
export const signUpPage = () => {
  const code = getPendingInvite();
  return code ? `/join/${code}` : "/start";
};
