import { loadEnv } from "vite";
import { Buffer } from "node:buffer";

const production = {
  serverFunctionOrigin: "https://payroll.mitcoman.com",
  supabaseUrl: "https://milcjipktyhlwiriujrw.supabase.co",
  supabaseAnonKey:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1pbGNqaXBrdHlobHdpcml1anJ3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgxNzE2ODgsImV4cCI6MjEwMzc0NzY4OH0.kl4tQZKyt-41vtFYZ4hqwOIOvRnkYLnqC0KwoFE7YZk",
};

function validateHttpsOrigin(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required for a staging build.`);

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid HTTPS origin.`);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${name} must be a valid HTTPS origin without a path or credentials.`);
  }
  return url.origin;
}

function isPublishableSupabaseKey(value: string): boolean {
  if (value.startsWith("sb_publishable_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
      role?: unknown;
    };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

function stagingBuildEnvironment() {
  const env = loadEnv("staging", process.cwd(), "");
  const serverFunctionOrigin = validateHttpsOrigin(
    env["PAYROLL_STAGING_SERVER_FUNCTION_ORIGIN"],
    "PAYROLL_STAGING_SERVER_FUNCTION_ORIGIN",
  );
  const supabaseUrl = validateHttpsOrigin(
    env["PAYROLL_STAGING_SUPABASE_URL"],
    "PAYROLL_STAGING_SUPABASE_URL",
  );
  const supabaseAnonKey = env["PAYROLL_STAGING_SUPABASE_ANON_KEY"];

  if (serverFunctionOrigin === production.serverFunctionOrigin) {
    throw new Error("The staging server-function origin must not target production.");
  }
  if (
    !new URL(supabaseUrl).hostname.endsWith(".supabase.co") ||
    supabaseUrl === production.supabaseUrl
  ) {
    throw new Error("PAYROLL_STAGING_SUPABASE_URL must identify a separate Supabase project.");
  }
  if (
    !supabaseAnonKey ||
    supabaseAnonKey === production.supabaseAnonKey ||
    !isPublishableSupabaseKey(supabaseAnonKey)
  ) {
    throw new Error("PAYROLL_STAGING_SUPABASE_ANON_KEY must be a staging publishable key.");
  }

  return { serverFunctionOrigin, supabaseUrl, supabaseAnonKey };
}

export function payrollBuildDefines(mode: string): Record<string, string> {
  const environment =
    mode === "staging"
      ? stagingBuildEnvironment()
      : mode === "production" || mode === "development" || mode === "test"
        ? production
        : (() => {
            throw new Error(`Unsupported build mode "${mode}". Use production or staging.`);
          })();

  return {
    __PAYROLL_SERVER_FUNCTION_ORIGIN__: JSON.stringify(environment.serverFunctionOrigin),
    __PAYROLL_SUPABASE_URL__: JSON.stringify(environment.supabaseUrl),
    __PAYROLL_SUPABASE_ANON_KEY__: JSON.stringify(environment.supabaseAnonKey),
  };
}

export function payrollBuildModeFromArguments(): string {
  const equalsMode = process.argv.find((argument) => argument.startsWith("--mode="));
  if (equalsMode) return equalsMode.slice("--mode=".length);
  const modeIndex = process.argv.indexOf("--mode");
  if (modeIndex >= 0) return process.argv[modeIndex + 1] ?? "";
  return process.env["VITEST"] ? "test" : "production";
}
