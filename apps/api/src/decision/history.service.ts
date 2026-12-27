import { Injectable } from '@nestjs/common';
import type { DecisionEntry, DecisionList, DecisionQuery } from '@venzini/contracts';
import { z } from 'zod';
import { VenziniError } from '../core/errors/venzini-error';
import { DecisionLogRepository } from './decision-log.repository';
import { toEntry, toListItem } from './history';

const isUuid = (id: string) => z.guid().safeParse(id).success;

/** HistoryService (MOD-DEC, SDD 5.6.5): API-17 and API-18, read-only for the three roles (FR-73, NFR-14). */
@Injectable()
export class HistoryService {
  constructor(private readonly log: DecisionLogRepository) {}

  /** API-17. Nobody has an ID that is not a UUID: an empty list, and PostgreSQL is not asked. */
  async list(query: DecisionQuery): Promise<DecisionList> {
    const { page, page_size, user } = query;
    const { items, total } =
      user && !isUuid(user) ? { items: [], total: 0 } : await this.log.list(query);
    return { items: items.map(toListItem), page, page_size, total };
  }

  /** API-18. */
  async get(id: string): Promise<DecisionEntry> {
    const row = isUuid(id) ? await this.log.get(id) : null;
    if (!row) throw new VenziniError('ERR-API-01');
    return toEntry(row);
  }
}
