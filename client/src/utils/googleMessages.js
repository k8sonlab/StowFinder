// What the server's redirect codes (?error=... on the sign-in page, ?oidc_error=... on Settings) mean for a person
export const GOOGLE_MESSAGES = {
  google_off: 'Sign-in with Google is not set up on this server.',
  google_failed: 'Sign-in with Google did not work. Please try again.',
  google_not_linked: 'That Google account is not linked to an account here. Sign in with your password, then link it under Settings → My account.',
  account_disabled: 'The account linked to that Google account is disabled.',
  google_taken: 'That Google account is already linked to another account.',
  expired: 'The sign-in took too long. Please try again.',
  login_first: 'Sign in with your username and password first.'
};

export const googleMessage = (code) => GOOGLE_MESSAGES[code] || (code ? GOOGLE_MESSAGES.google_failed : '');
