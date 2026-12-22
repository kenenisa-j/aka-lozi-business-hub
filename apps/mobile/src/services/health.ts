import { apiRequest } from "@/services/api-client";
import type { HealthResponse } from "@/types/api";

export async function checkApiHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/api/health", { method: "GET" });
}
