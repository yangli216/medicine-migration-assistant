import assert from "node:assert/strict";
import test from "node:test";
import { canRevalidateFactoryPolicy, isUnmatchedFactoryError } from "../src/factoryPolicy.js";
import {
  hasSuccessfulTargetTrial,
  latestTargetTrialByRow,
  targetTrialIdentity,
} from "../src/trialMigration.js";

const profile = {
  kind: "Oracle",
  host: " DB.EXAMPLE.COM ",
  port: 1521,
  serviceName: "ORCL",
  username: "PHIS",
};

test("factory shortcut recognizes missing matches without treating permission or connection failures as missing factories", () => {
  assert.equal(isUnmatchedFactoryError('单条试迁移未通过：生产厂家“测试厂家11”未匹配；目标事务未提交，已自动回滚'), true);
  assert.equal(isUnmatchedFactoryError("生产厂家写入失败：ORA-01031 权限不足"), false);
  assert.equal(isUnmatchedFactoryError("未匹配到目标药品"), false);
  assert.equal(isUnmatchedFactoryError(null), false);
});

test("factory policy may rebuild a rolled-back trial but must preserve any executed batch", () => {
  const detail = {
    batch: { status: "VALIDATED", successCount: 0 },
    rows: [{ status: "VALIDATED" }],
    audits: [{ operation: "TRIAL_ROLLBACK", result: "SUCCESS" }],
  };
  assert.equal(canRevalidateFactoryPolicy(detail), true);
  assert.equal(canRevalidateFactoryPolicy(null), false);
  for (const status of ["RUNNING", "PARTIAL", "SUCCESS", "UNDONE", "UNDO_PARTIAL"]) {
    assert.equal(canRevalidateFactoryPolicy({ ...detail, batch: { status, successCount: 0 } }), false, status);
  }
  assert.equal(canRevalidateFactoryPolicy({ ...detail, batch: { ...detail.batch, successCount: 1 } }), false);
  assert.equal(canRevalidateFactoryPolicy({ ...detail, rows: [{ status: "SUCCESS" }] }), false);
  assert.equal(canRevalidateFactoryPolicy({ ...detail, audits: [{ operation: "TRIAL_ROLLBACK", afterData: { rolledBack: false } }] }), false);
});

test("target trial identity normalizes connection fields", () => {
  assert.deepEqual(targetTrialIdentity(profile), {
    kind: "oracle",
    host: "db.example.com",
    port: 1521,
    database: "",
    schema: "",
    serviceName: "orcl",
    username: "phis",
  });
});

test("latest trial result remains stable per row", () => {
  const identity = targetTrialIdentity(profile);
  const audits = [
    {
      rowId: "row-1",
      operation: "TRIAL_ROLLBACK",
      result: "FAILED",
      operatedAt: "2026-08-21T08:00:00Z",
      afterData: { targetIdentity: identity, rolledBack: true },
    },
    {
      rowId: "row-1",
      operation: "TRIAL_ROLLBACK",
      result: "SUCCESS",
      operatedAt: "2026-08-21T08:01:00Z",
      afterData: { targetIdentity: identity, rolledBack: true },
    },
  ];
  assert.equal(latestTargetTrialByRow(audits, profile).get("row-1").result, "SUCCESS");
  assert.equal(hasSuccessfulTargetTrial(audits, profile), true);
});

test("trial from another target does not unlock formal migration", () => {
  const audits = [
    {
      rowId: "row-1",
      operation: "TRIAL_ROLLBACK",
      result: "SUCCESS",
      operatedAt: "2026-08-21T08:01:00Z",
      afterData: {
        targetIdentity: targetTrialIdentity({ ...profile, host: "other-db" }),
        rolledBack: true,
      },
    },
  ];
  assert.equal(hasSuccessfulTargetTrial(audits, profile), false);
});
