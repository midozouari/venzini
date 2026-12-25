import { Injectable, Param, type PipeTransform } from '@nestjs/common';
import { VenziniError } from '../errors/venzini-error';

/** PostgreSQL text cannot hold a NUL character, so no row has such an ID: "not found", never a 500. */
@Injectable()
export class IdPipe implements PipeTransform<string, string> {
  transform(id: string): string {
    if (id.includes('\0')) throw new VenziniError('ERR-API-01');
    return id;
  }
}

/**
 * An ID in the path: `byId(@IdParam('id') id: string)`. Use it for every free-text ID. It runs after the
 * guards, so a missing session or role still answers first. A badly encoded ID (`%FF`) never gets here: the
 * exception filter answers it.
 */
export const IdParam = (name: string): ParameterDecorator => Param(name, new IdPipe());
