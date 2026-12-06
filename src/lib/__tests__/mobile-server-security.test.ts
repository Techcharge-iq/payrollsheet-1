import { describe, expect, it } from "vitest";

import {
  addMobileCorsHeaders,
  createMobileCorsPreflight,
  guardServerFunctionRequest,
  isCsrfFetchSiteAllowed,
  isCsrfRequestOriginAllowed,
  SERVER_FUNCTION_BODY_LIMIT,
} from "../mobile-server-security";
import { createServerFunctionFetch } from "../server-function-fetch";
import { getNativeAuthCallbackCode } from "../native-auth-callback";

describe("native server-function transport security", () => {
  it("allows same-origin and exact Capacitor CSRF origins, but rejects other cross-site requests", () => {
    expect(
      isCsrfRequestOriginAllowed(
        "https://payroll.mitcoman.com",
        "https://payroll.mitcoman.com/_serverFn/save",
      ),
    ).toBe(true);
    expect(
      isCsrfRequestOriginAllowed(
        "https://attacker.example",
        "https://payroll.mitcoman.com/_serverFn/save",
      ),
    ).toBe(false);
    expect(isCsrfFetchSiteAllowed("same-origin", "https://payroll.mitcoman.com")).toBe(true);
    expect(isCsrfFetchSiteAllowed("cross-site", "https://localhost")).toBe(true);
    expect(isCsrfFetchSiteAllowed(undefined, "capacitor://localhost")).toBe(true);
    expect(isCsrfFetchSiteAllowed("cross-site", "https://attacker.example")).toBe(false);
  });

  it.each(["https://localhost", "capacitor://localhost"])(
    "allows an exact Capacitor origin through preflight: %s",
    (origin) => {
      const request = new Request("https://payroll.mitcoman.com/_serverFn/save", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "authorization,content-type,x-tsr-serverfn",
        },
      });

      const response = createMobileCorsPreflight(request);

      expect(response?.status).toBe(204);
      expect(response?.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(response?.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    },
  );

  it("rejects untrusted origins, methods, and headers during preflight", () => {
    const makeRequest = (origin: string, method: string, headers: string) =>
      new Request("https://payroll.mitcoman.com/_serverFn/save", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": method,
          "Access-Control-Request-Headers": headers,
        },
      });

    expect(
      createMobileCorsPreflight(makeRequest("https://attacker.example", "POST", ""))?.status,
    ).toBe(403);
    expect(createMobileCorsPreflight(makeRequest("https://localhost", "GET", ""))?.status).toBe(
      405,
    );
    expect(
      createMobileCorsPreflight(makeRequest("https://localhost", "POST", "x-untrusted"))?.status,
    ).toBe(403);
  });

  it("adds CORS only for allowed origins and limits streamed server-function bodies", async () => {
    const allowedRequest = new Request("https://payroll.mitcoman.com/_serverFn/save", {
      method: "POST",
      headers: { Origin: "https://localhost" },
    });
    const response = addMobileCorsHeaders(allowedRequest, new Response("ok"));
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://localhost");

    const untrustedRequest = new Request("https://payroll.mitcoman.com/_serverFn/save", {
      method: "POST",
      headers: { Origin: "https://attacker.example" },
    });
    expect(
      addMobileCorsHeaders(untrustedRequest, new Response("ok")).headers.get(
        "Access-Control-Allow-Origin",
      ),
    ).toBeNull();

    const oversizedByHeader = guardServerFunctionRequest(
      new Request("https://payroll.mitcoman.com/_serverFn/save", {
        method: "POST",
        headers: { "Content-Length": "5" },
        body: "12345",
      }),
      4,
    );
    expect("response" in oversizedByHeader && oversizedByHeader.response.status).toBe(413);

    const streamed = guardServerFunctionRequest(
      new Request("https://payroll.mitcoman.com/_serverFn/save", {
        method: "POST",
        body: "12345",
      }),
      4,
    );
    if ("response" in streamed) throw new Error("Expected a streamed body guard.");
    await expect(streamed.request.text()).rejects.toThrow("request body is too large");
    expect(streamed.bodyExceeded()).toBe(true);

    const abortController = new AbortController();
    const original = new Request("https://payroll.mitcoman.com/_serverFn/save?data=1", {
      method: "POST",
      headers: {
        Authorization: "Bearer session-token",
        "Content-Type": "application/json",
        "x-request-trace": "trace-1",
      },
      body: '{"value":1}',
      signal: abortController.signal,
    });
    const guardedOriginal = guardServerFunctionRequest(original);
    if ("response" in guardedOriginal) throw new Error("Expected a guarded request.");
    expect(guardedOriginal.request.url).toBe(original.url);
    expect(guardedOriginal.request.method).toBe("POST");
    expect(guardedOriginal.request.headers.get("Authorization")).toBe("Bearer session-token");
    expect(guardedOriginal.request.headers.get("x-request-trace")).toBe("trace-1");
    expect(original.body?.locked).toBe(true);
    expect(await guardedOriginal.request.text()).toBe('{"value":1}');
    abortController.abort(new Error("client cancelled"));
    expect(guardedOriginal.request.signal.aborted).toBe(true);

    const atLimit = guardServerFunctionRequest(
      new Request("https://payroll.mitcoman.com/_serverFn/save", {
        method: "POST",
        headers: { "Content-Length": String(SERVER_FUNCTION_BODY_LIMIT) },
        body: "1",
      }),
    );
    expect("response" in atLimit).toBe(false);
  });
});

describe("TanStack native server-function fetch", () => {
  it("rewrites only relative RPC requests and preserves bearer headers without cookies", async () => {
    const calls: Array<{ input: RequestInfo | URL; init: RequestInit | undefined }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response("ok");
    };
    const nativeFetch = createServerFunctionFetch(() => true, fetchImpl);

    await nativeFetch("/_serverFn/savePayrollLines?data=1", {
      method: "POST",
      headers: {
        Authorization: "Bearer session-token",
        "Content-Type": "application/json",
        Cookie: "browser-session=must-not-cross",
      },
      body: "{}",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.input.toString()).toBe(
      "https://payroll.mitcoman.com/_serverFn/savePayrollLines?data=1",
    );
    const init = calls[0]?.init;
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-token");
    expect(new Headers(init?.headers).get("Cookie")).toBeNull();
    expect(init?.credentials).toBe("omit");
  });

  it("leaves browser requests untouched and rejects other native URLs", async () => {
    const calls: Array<{ input: RequestInfo | URL; init: RequestInit | undefined }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      return new Response("ok");
    };
    const input = "/_serverFn/save";
    const init = { method: "POST" };

    await createServerFunctionFetch(() => false, fetchImpl)(input, init);
    expect(calls[0]?.input).toBe(input);
    expect(calls[0]?.init).toBe(init);

    expect(() =>
      createServerFunctionFetch(() => true, fetchImpl)("https://attacker.example/_serverFn/save"),
    ).toThrow("relative RPC URL");
    expect(() =>
      createServerFunctionFetch(() => true, fetchImpl)("/_serverFn/save", { method: "GET" }),
    ).toThrow("must use POST");
  });
});

describe("native authentication callback validation", () => {
  it("accepts only the exact hosted HTTPS callback and requires a bounded code", () => {
    expect(
      getNativeAuthCallbackCode("https://payroll.mitcoman.com/auth/callback?code=valid-code"),
    ).toBe("valid-code");
    expect(
      getNativeAuthCallbackCode("https://attacker.example/auth/callback?code=valid-code"),
    ).toBeNull();
    expect(() =>
      getNativeAuthCallbackCode(
        "https://payroll.mitcoman.com/auth/callback?code=valid-code&error=access_denied",
      ),
    ).toThrow("rejected or has expired");
  });
});
