import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import {
  addMobileCorsHeaders,
  createMobileCorsPreflight,
  guardServerFunctionRequest,
  serverFunctionBodyTooLargeResponse,
} from "./lib/mobile-server-security";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const preflight = createMobileCorsPreflight(request);
    if (preflight) return preflight;

    const guarded = guardServerFunctionRequest(request);
    if ("response" in guarded) return addMobileCorsHeaders(request, guarded.response);

    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(guarded.request, env, ctx);
      if (guarded.bodyExceeded()) {
        return addMobileCorsHeaders(request, serverFunctionBodyTooLargeResponse());
      }
      return addMobileCorsHeaders(request, await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      if (guarded.bodyExceeded()) {
        return addMobileCorsHeaders(request, serverFunctionBodyTooLargeResponse());
      }
      console.error(error);
      return addMobileCorsHeaders(
        request,
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};
