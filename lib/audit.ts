import { getDb } from "./db";
import { auditEvents } from "../db/schema";

/**
 * The closed set of auditable operations.
 *
 * The union mirrors what the admin UI and report export can do; adding a new
 * mutation should add a member here so its audit row stays searchable.
 */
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

/**
 * Payload for one audit row.
 *
 * `actorUserId` is nullable because some events are system-initiated. `before`
 * and `after` are stored as JSON snapshots; keep them small and free of secrets.
 */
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
 *
 * Missing `before`/`after` values are stored as JSON null, keeping the column
 * shape consistent for readers.
 *
 * @param input - What happened, to whom, and the before/after snapshots.
 * @param tx - The caller's transaction; omit to write on the primary client.
 * @throws Rethrows database errors so the surrounding transaction can roll back.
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
