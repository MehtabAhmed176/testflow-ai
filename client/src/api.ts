export const API_BASE = "http://localhost:4000/api";
const sessionEvents = new EventTarget();

export function onReviewerSessionRequired(listener: () => void) {
  sessionEvents.addEventListener("reviewer-session-required", listener);
  return () => sessionEvents.removeEventListener("reviewer-session-required", listener);
}

export class ApiError extends Error {
  readonly status: number;
  readonly serverMessage: string;
  constructor(status: number, serverMessage: string, details = "") {
    super([serverMessage, details].filter(Boolean).join(": "));
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

export async function apiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(`${API_BASE}${path}`, { credentials: "include", ...options }); }
  catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new Error("Could not reach the API. Check the backend and your connection, then retry.", { cause: error });
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => undefined);
  if (!response.ok) {
    if (response.status === 401 && data?.code === "REVIEWER_SESSION_REQUIRED" && !path.startsWith("/auth/")) {
      sessionEvents.dispatchEvent(new Event("reviewer-session-required"));
    }
    const details = Array.isArray(data?.errors)
      ? data.errors.map((issue: { path?: (string | number)[]; message?: string }) =>
          `${issue.path?.length ? `${issue.path.join(".")}: ` : ""}${issue.message ?? "Validation failed"}`).join("; ")
      : "";
    throw new ApiError(response.status, data?.message || `Request failed (${response.status})`, details);
  }
  if (data === undefined) throw new Error("The API returned an invalid JSON response.");
  return data as T;
}
