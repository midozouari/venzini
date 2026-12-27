import { Injectable } from '@nestjs/common';
import type { EditRequest } from '@venzini/contracts';
import type { Prisma } from '../generated/prisma/client';
import { byId } from '../routing/plan.repository';
import { EditSnapshot, type RiskRow } from './edit-rows';

/**
 * EditRepository (MOD-EDIT, SDD 5.2): the tables it owns, TBL-22 risk and TBL-23 plan_edit. The edits are
 * append-only: the API's database role can neither change nor delete one.
 */
@Injectable()
export class EditRepository {
  /** The risks of the plan as it is now; those of its version before are gone (FR-61). */
  async replaceRisks(
    tx: Prisma.TransactionClient,
    plan_id: string,
    risks: readonly RiskRow[],
  ): Promise<void> {
    await tx.risk.deleteMany({ where: { plan_id } });
    if (risks.length > 0) await tx.risk.createMany({ data: risks.map((r) => ({ ...r, plan_id })) });
  }

  /**
   * What the manager changed to get this plan (FR-72): its own reorders and moves, and the quantity edits whose
   * litres the plan still has to respect, oldest first.
   */
  async inForce(tx: Prisma.TransactionClient, plan_id: string, quantityEditIds: readonly string[]) {
    const rows = await tx.planEdit.findMany({
      where: {
        OR: [
          { plan_id, kind: { in: ['reorder', 'move'] } },
          { edit_id: { in: [...quantityEditIds] } },
        ],
      },
    });
    return rows
      .sort((a, b) => byId(a.edit_id, b.edit_id))
      .map((e) => ({
        edit_id: e.edit_id,
        kind: e.kind,
        at: e.created_at.toISOString(),
        before: EditSnapshot.parse(e.before),
        after: EditSnapshot.parse(e.after),
      }));
  }

  /** An ID for an edit that is stored later. */
  async nextId(tx: Prisma.TransactionClient): Promise<string> {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT next_plan_edit_id() AS id`;
    return rows[0]!.id;
  }

  async append(
    tx: Prisma.TransactionClient,
    edit: {
      plan_id: string;
      user_id: string;
      /** Given for a quantity edit, whose plan names it (plan.constraints). */
      edit_id?: string;
      kind: EditRequest['kind'];
      created_at: Date;
      before: EditSnapshot;
      after: EditSnapshot;
    },
  ): Promise<void> {
    await tx.planEdit.createMany({
      data: [
        {
          ...edit,
          before: EditSnapshot.parse(edit.before),
          after: EditSnapshot.parse(edit.after),
        },
      ],
    });
  }
}
