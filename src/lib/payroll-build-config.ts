export const SERVER_FUNCTION_ORIGIN = new URL(__PAYROLL_SERVER_FUNCTION_ORIGIN__);
export const AUTH_CALLBACK_URL = new URL("/auth/callback", SERVER_FUNCTION_ORIGIN).toString();
