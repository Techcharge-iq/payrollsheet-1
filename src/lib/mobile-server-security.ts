export const SERVER_FUNCTION_PATH_PREFIX = "/_serverFn/";
export const SERVER_FUNCTION_BODY_LIMIT = 16 * 1024 * 1024;
export const CAPACITOR_WEB_ORIGINS = new Set(["https://localhost", "capacitor://localhost"]);

const allowedRequestHeaders = new Set([
  "accept",
  "authorization",
  "content-type",
  "x-tsr-serverfn",
]);

function isServerFunctionPath(pathname: string) {
  return pathname.startsWith(SERVER_FUNCTION_PATH_PREFIX);
}

function responseWithVary(headers: Headers, value: string) {
  const vary = headers.get("Vary");
  if (!vary) {
    headers.set("Vary", value);
    return;
  }
  if (vary.trim() === "*") return;
  const values = vary.split(",").map((item) => item.trim().toLowerCase());
  if (!values.includes(value.toLowerCase())) headers.set("Vary", `${vary}, ${value}`);
}

function textResponse(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

export function isCapacitorOrigin(origin: string | null): origin is string {
  return origin !== null && CAPACITOR_WEB_ORIGINS.has(origin);
}

export function isCsrfRequestOriginAllowed(origin: string | null | undefined, requestUrl: string) {
  return origin === new URL(requestUrl).origin || isCapacitorOrigin(origin ?? null);
}

export function isCsrfFetchSiteAllowed(site: string | null | undefined, origin: string | null) {
  return (
    site === "same-origin" || ((site === "cross-site" || site == null) && isCapacitorOrigin(origin))
  );
}

export function createMobileCorsPreflight(request: Request): Response | null {
  const url = new URL(request.url);
  if (request.method !== "OPTIONS" || !isServerFunctionPath(url.pathname)) return null;

  const origin = request.headers.get("Origin");
  if (!isCapacitorOrigin(origin)) return textResponse(403, "Origin is not allowed.");

  const method = request.headers.get("Access-Control-Request-Method");
  if (method !== "POST") return textResponse(405, "Only POST server functions are allowed.");

  const requestedHeaders = request.headers
    .get("Access-Control-Request-Headers")
    ?.split(",")
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);
  if (requestedHeaders?.some((header) => !allowedRequestHeaders.has(header))) {
    return textResponse(403, "A requested header is not allowed.");
  }

  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Authorization, Content-Type, x-tsr-serverFn",
      "Access-Control-Max-Age": "600",
      Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    },
  });
}

export function addMobileCorsHeaders(request: Request, response: Response): Response {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  if (!isServerFunctionPath(url.pathname) || !isCapacitorOrigin(origin)) return response;

  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  responseWithVary(headers, "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export type GuardedServerFunctionRequest =
  { request: Request; bodyExceeded: () => boolean } | { response: Response };

function snapshotRequestInit(request: Request): Omit<RequestInit, "body"> {
  return {
    method: request.method,
    headers: new Headers(request.headers),
    signal: request.signal,
    cache: request.cache,
    credentials: request.credentials,
    integrity: request.integrity,
    keepalive: request.keepalive,
    mode: request.mode,
    redirect: request.redirect,
    referrer: request.referrer,
    referrerPolicy: request.referrerPolicy,
  };
}

export function guardServerFunctionRequest(
  request: Request,
  maxBytes = SERVER_FUNCTION_BODY_LIMIT,
): GuardedServerFunctionRequest {
  const url = new URL(request.url);
  if (request.method !== "POST" || !isServerFunctionPath(url.pathname)) {
    return { request, bodyExceeded: () => false };
  }

  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      return { response: textResponse(400, "Invalid Content-Length.") };
    }
    if (Number(contentLength) > maxBytes) {
      return { response: textResponse(413, "Server-function request body is too large.") };
    }
  }

  if (!request.body) return { request, bodyExceeded: () => false };

  const requestUrl = request.url;
  const requestInit = snapshotRequestInit(request);
  const reader = request.body.getReader();
  let bytesRead = 0;
  let exceeded = false;
  const limitedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }

      bytesRead += value.byteLength;
      if (bytesRead > maxBytes) {
        exceeded = true;
        try {
          await reader.cancel();
        } catch {
          // The rejected downstream body still produces the authoritative 413.
        }
        controller.error(new Error("Server-function request body is too large."));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  const init: RequestInit & { duplex: "half" } = {
    ...requestInit,
    body: limitedBody,
    duplex: "half",
  };
  return {
    request: new Request(requestUrl, init),
    bodyExceeded: () => exceeded,
  };
}

export function serverFunctionBodyTooLargeResponse() {
  return textResponse(413, "Server-function request body is too large.");
}
