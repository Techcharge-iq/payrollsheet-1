import { SERVER_FUNCTION_ORIGIN } from "./payroll-build-config";

const AUTH_CALLBACK_ORIGIN = SERVER_FUNCTION_ORIGIN.origin;
const AUTH_CALLBACK_PATH = "/auth/callback";

export function getNativeAuthCallbackCode(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.origin !== AUTH_CALLBACK_ORIGIN || url.pathname !== AUTH_CALLBACK_PATH) return null;
  if (url.searchParams.has("error")) {
    throw new Error("The sign-in link was rejected or has expired.");
  }

  const code = url.searchParams.get("code");
  if (!code || code.length > 4096) {
    throw new Error("The sign-in link is invalid or has expired.");
  }
  return code;
}
