import { Injectable } from '@nestjs/common';
import type { RouteEditRequest } from '@venzini/contracts';
import type { Prisma } from '../generated/prisma/client';
import { EditSnapshot, type RiskRow } from './edit-rows';

/** EditRepository (MOD-EDIT, SDD 5.2): the tables it owns, TBL-22 risk and TBL-23 plan_edit (append-only). */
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

  async append(
    tx: Prisma.TransactionClient,
    edit: {
      plan_id: string;
      user_id: string;
      kind: RouteEditRequest['kind'];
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
