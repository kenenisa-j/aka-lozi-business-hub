export type AppEnvironment = "development" | "staging" | "production";

export interface ApiConfig {
  baseUrl: string | null;
  environment: AppEnvironment;
  isConfigured: boolean;
  configError: string | null;
}

const VALID_ENVS: ReadonlySet<string> = new Set([
  "development",
  "staging",
  "production",
]);

function normalizeEnvironment(raw: string | undefined): AppEnvironment {
  if (raw && VALID_ENVS.has(raw)) {
    return raw as AppEnvironment;
  }
  return __DEV__ ? "development" : "production";
}

function normalizeUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.replace(/\/+$/, "");
}

export function getApiConfig(): ApiConfig {
  const environment = normalizeEnvironment(process.env.EXPO_PUBLIC_APP_ENV);
  const rawUrl = normalizeUrl(process.env.EXPO_PUBLIC_API_BASE_URL);

  if (!rawUrl) {
    return {
      baseUrl: null,
      environment,
      isConfigured: false,
      configError:
        "EXPO_PUBLIC_API_BASE_URL is not set. Configure it in apps/mobile/.env.local (development) or your build environment.",
    };
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        baseUrl: null,
        environment,
        isConfigured: false,
        configError: "EXPO_PUBLIC_API_BASE_URL must use http:// or https://.",
      };
    }

    if (environment === "production" && parsed.protocol !== "https:") {
      return {
        baseUrl: null,
        environment,
        isConfigured: false,
        configError:
          "Production builds require an https:// EXPO_PUBLIC_API_BASE_URL.",
      };
    }

    return {
      baseUrl: rawUrl,
      environment,
      isConfigured: true,
      configError: null,
    };
  } catch {
    return {
      baseUrl: null,
      environment,
      isConfigured: false,
      configError: "EXPO_PUBLIC_API_BASE_URL is not a valid URL.",
    };
  }
}
