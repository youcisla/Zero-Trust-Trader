// Plain-language eToro connect failures, shared by the app shell banner
// (legacy /?error=… landing) and the /login error banner
// (callback landing /login?error=…). Codes never reach the user raw.
export const CONNECT_ERRORS: Record<string, string> = {
  invalid_state: "The eToro sign-in link expired or did not match. Please connect again.",
  token_exchange_failed: "eToro did not return a token. Please connect again.",
  id_token_invalid: "eToro sign-in could not be verified. Please connect again.",
  id_token_missing: "eToro sign-in could not be verified. Please connect again.",
  etoro_denied: "You cancelled the eToro sign-in, so nothing was connected.",
  callback_failed: "Connecting to eToro failed. Please try again.",
};
