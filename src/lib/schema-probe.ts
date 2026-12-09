/** Read-only checks for whether a table or database action exists, from a data API error. */
export interface ProbeError {
  code?: string;
  message?: string;
  hint?: string | null;
  details?: string | null;
}

export type ProbeState = "found" | "missing" | "no_access" | "unknown";

export function classifyTableProbe(error: ProbeError | null): ProbeState {
  if (!error) return "found";
  if (error.code === "PGRST205" || error.code === "42P01") return "missing";
  if (/could not find the table|does not exist/i.test(error.message ?? "")) return "missing";
  if (error.code === "42501" || /permission denied/i.test(error.message ?? "")) return "no_access";
  return "unknown";
}

/**
 * For a call made with the action's real parameter names and empty values: the data API
 * answers "function not found" only when the action is absent; an action that exists
 * rejects the empty values itself before writing anything.
 */
export function classifyActionProbe(error: ProbeError | null): ProbeState {
  if (!error) return "found";
  if (error.code === "PGRST202" || error.code === "42883") return "missing";
  if (/could not find the function/i.test(error.message ?? "")) return "missing";
  if (error.code === "42501") return "no_access";
  if (!error.code && !error.message) return "unknown";
  if (/fetch failed|network|timeout/i.test(error.message ?? "")) return "unknown";
  return "found";
}

/** True when a "function not found" hint names this exact function (wrong arguments, but it exists). */
export function hintNamesFunction(name: string, error: ProbeError | null): boolean {
  if (!error) return true;
  if (error.code !== "PGRST202") return true;
  return new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(error.hint ?? "");
}
