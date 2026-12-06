import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";
import { Capacitor } from "@capacitor/core";

import { renderErrorPage } from "./lib/error-page";
import { createServerFunctionFetch } from "./lib/server-function-fetch";
import { isCsrfFetchSiteAllowed, isCsrfRequestOriginAllowed } from "./lib/mobile-server-security";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
  origin: (origin, ctx) => isCsrfRequestOriginAllowed(origin, ctx.request.url),
  secFetchSite: (site, ctx) => isCsrfFetchSiteAllowed(site, ctx.request.headers.get("Origin")),
});

export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
  serverFns: {
    fetch: createServerFunctionFetch(() => Capacitor.isNativePlatform()),
  },
}));
