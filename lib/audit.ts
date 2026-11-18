import { getDb } from "./db";
import { auditEvents } from "../db/schema";

export type AuditAction =
  | "user.create"
  | "user.permissions.update"
  | "user.disable"
  | "user.reactivate"
  | "user.remove"
  | "inspection.export"
  | "door.create"
  | "door.update"
  | "door.disable"
  | "door.purge";

type AuditInput = {
  actorUserId: string | null;
  action: AuditAction;
  entityType: "user" | "door" | "report";
  entityId: string | null;
  before?: unknown;
  after?: unknown;
};

/**
 * Writes an audit row. Accepts an optional transaction so the mutation and its
 * audit entry commit together — an action that changed something without a
 * record would be worse than a failed action.
 */
export async function logAudit(
  input: AuditInput,
  tx?: Pick<ReturnType<typeof getDb>, "insert">,
): Promise<void> {
  const executor = tx ?? getDb();

  await executor.insert(auditEvents).values({
    actorUserId: input.actorUserId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
  });
}
