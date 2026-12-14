// Plain-language eToro connect failures, shared by the app shell banner
// (legacy /?error=… landing) and the /login error banner
// (callback landing /login?error=…). Our own codes never reach the user
// raw. eToro's code/description can appear underneath as a detail line,
// but only through providerErrorLine, which drops anything that is not
// a plain, secret-free provider message (src/lib/provider-error.ts).
export const CONNECT_ERRORS: Record<string, string> = {
  invalid_state: "The eToro sign-in link expired or did not match. Please connect again.",
  token_exchange_failed: "eToro did not return a token. Please connect again.",
  id_token_invalid: "eToro sign-in could not be verified. Please connect again.",
  id_token_missing: "eToro sign-in could not be verified. Please connect again.",
  etoro_denied: "You cancelled the eToro sign-in, so nothing was connected.",
  etoro_provider_error:
    "eToro could not finish the sign-in. Nothing was connected and nothing was traded. Please try again.",
  id_token_nonce_mismatch: "eToro sign-in could not be verified. Please connect again.",
  callback_failed: "Connecting to eToro failed. Please try again.",
  session_cookie_failed:
    "eToro signed you in, but this browser did not keep the sign-in cookie. Allow cookies for this site, then connect again. Nothing was traded.",
};
