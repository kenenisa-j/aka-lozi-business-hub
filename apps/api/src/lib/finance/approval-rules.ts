export type ApprovalDecision = "pending" | "approved" | "rejected";
export type CompletedApprovalDecision = Exclude<ApprovalDecision, "pending">;

export function resolveApprovalRoundDecision(
  decisions: readonly ApprovalDecision[],
): CompletedApprovalDecision | null {
  if (decisions.includes("rejected")) {
    return "rejected";
  }
  if (
    decisions.length === 3 &&
    decisions.every((decision) => decision === "approved")
  ) {
    return "approved";
  }
  return null;
}

export function isIdenticalApprovalDecision(
  existingDecision: ApprovalDecision,
  existingComment: string | null,
  nextDecision: CompletedApprovalDecision,
  nextComment: string | null,
): boolean {
  return (
    existingDecision === nextDecision && existingComment === nextComment
  );
}
