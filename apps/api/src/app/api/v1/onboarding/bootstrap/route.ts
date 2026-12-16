import { requireAuthenticatedActor } from "@/lib/auth/supabase-request";
import { safely } from "@/lib/api/route-utils";
import { bootstrapAkaLoziWorkspace } from "@/db/bootstrap";
import {
  assertConfiguredFounder,
  getConfiguredFounderInput,
} from "@/lib/onboarding/founder-config";

export async function POST(request: Request) {
  return safely(async () => {
    const actor = await requireAuthenticatedActor(request);
    const founderInput = getConfiguredFounderInput();

    assertConfiguredFounder(actor.userId, founderInput);

    const result = await bootstrapAkaLoziWorkspace(founderInput, actor);
    return Response.json(result, { status: 201 });
  });
}
