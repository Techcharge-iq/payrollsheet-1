const SERVER_FUNCTION_ORIGIN = new URL("https://payroll.mitcoman.com");
const CAPACITOR_LOCAL_ORIGIN = "https://capacitor.local";

export function createServerFunctionFetch(
  isNativePlatform: () => boolean,
  fetchImpl: typeof fetch = globalThis.fetch,
): typeof fetch {
  return (input, init) => {
    if (!isNativePlatform()) return fetchImpl(input, init);

    const request = input instanceof Request ? input.clone() : undefined;
    const inputUrl = request ? request.url : input.toString();
    const localUrl = new URL(inputUrl, CAPACITOR_LOCAL_ORIGIN);
    if (
      localUrl.origin !== CAPACITOR_LOCAL_ORIGIN ||
      !localUrl.pathname.startsWith("/_serverFn/")
    ) {
      throw new Error("Native server-function requests must use TanStack's relative RPC URL.");
    }

    const destination = new URL(`${localUrl.pathname}${localUrl.search}`, SERVER_FUNCTION_ORIGIN);
    const headers = new Headers(request?.headers);
    if (init?.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    headers.delete("cookie");
    headers.delete("cookie2");
    const method = init?.method ?? request?.method;
    if (method && method.toUpperCase() !== "POST") {
      throw new Error("Native server-function requests must use POST.");
    }
    const body = init?.body !== undefined ? init.body : request?.body;
    const requestInit: RequestInit & { duplex?: "half" } = {
      ...init,
      ...(method ? { method } : {}),
      headers,
      credentials: "omit",
      ...(body !== undefined && body !== null ? { body, duplex: "half" as const } : {}),
      ...(!init?.signal && request?.signal ? { signal: request.signal } : {}),
    };

    return fetchImpl(destination, requestInit);
  };
}
