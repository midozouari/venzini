// P8-T1: what a good answer holds, for all 23 endpoints. Both runners read every 2xx answer of the shared tables
// with the same contract schemas, strictly (a key beyond the contract fails), so a page that works with the mock
// finds the same fields on the real API.
import {
  DecisionEntry,
  DecisionList,
  ErrorBody,
  Forecast,
  ForecastTotals,
  Health,
  Limits,
  LoginResponse,
  MeResponse,
  Network,
  PlanDecisionResponse,
  PlanView,
  Reference,
  Resources,
  SaveResourcesResponse,
  Station,
  StationList,
  StopDecisionResponse,
  Trip,
  TripList,
  User,
  UserList,
  type EndpointId,
} from '@venzini/contracts';
import { z } from 'zod';
import { deepStrict } from './deep-strict';
import type { ParityCase } from './phase-4';

type AnswerKey =
  | Exclude<EndpointId, 'API-04' | 'API-05'>
  | `API-04 ${'GET' | 'POST' | 'PATCH'}`
  | `API-05 ${'GET' | 'POST' | 'PATCH'}`;

/** The schema of each endpoint's good answer; null when it has no body (204). */
export const ANSWERS: Record<AnswerKey, z.ZodType | null> = {
  'API-01': LoginResponse,
  'API-02': null,
  'API-03': MeResponse,
  'API-04 GET': UserList,
  'API-04 POST': User,
  'API-04 PATCH': User,
  'API-05 GET': StationList,
  'API-05 POST': Station,
  'API-05 PATCH': Station,
  'API-06': Resources,
  'API-07': SaveResourcesResponse,
  'API-08': Trip,
  'API-09': Network,
  'API-10': Forecast,
  'API-11': PlanView,
  'API-12': PlanView,
  'API-13': PlanView,
  'API-14': Limits,
  'API-15': StopDecisionResponse,
  'API-16': PlanDecisionResponse,
  'API-17': DecisionList,
  'API-18': DecisionEntry,
  'API-19': ForecastTotals,
  'API-P1': Reference,
  'API-P2': PlanView,
  'API-P3': TripList,
  'API-P4': Health,
};

function schemaOf(c: ParityCase): z.ZodType | null {
  const key = c.endpoint in ANSWERS ? c.endpoint : `${c.endpoint} ${c.method}`;
  if (!(key in ANSWERS)) throw new Error(`No answer schema for ${key}`);
  return ANSWERS[key as AnswerKey];
}

/**
 * What is wrong with an answer's content, empty when nothing is: every key and value follows the contract of the
 * endpoint, or of the error body. `body` is null when the answer has none.
 */
export function answerProblems(c: ParityCase, status: number, body: unknown): string[] {
  const schema = status >= 400 ? ErrorBody : schemaOf(c);
  if (!schema) return body === null ? [] : ['a body where none is expected'];
  // The strict copy leaves the refinements out, so the contract itself is read too.
  return [schema, deepStrict(schema)].flatMap((s) => {
    const read = s.safeParse(body);
    return read.success ? [] : read.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  });
}
