export function isUnmatchedFactoryError(message) {
  return /生产厂家[^\n]*未匹配/.test(String(message || ""));
}

// Rebuilding a batch must never discard an already executed target write.
export function canRevalidateFactoryPolicy(detail) {
  return Boolean(
    detail &&
      ["VALIDATED", "INVALID", "FAILED"].includes(detail.batch.status) &&
      !detail.batch.successCount &&
      !detail.rows.some((row) =>
        ["SUCCESS", "UNDONE", "UNDO_FAILED"].includes(row.status),
      ) &&
      !(detail.audits || []).some(
        (audit) => audit.operation === "TRIAL_ROLLBACK" && audit.afterData?.rolledBack === false,
      ),
  );
}
