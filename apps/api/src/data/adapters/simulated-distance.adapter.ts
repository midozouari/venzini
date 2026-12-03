import { Injectable } from '@nestjs/common';
import type { DistanceMatrix, DistanceProvider } from '@venzini/contracts';
import { DistanceMatrixService } from '../distance-matrix.service';
import { selectMatrix } from '../engine/select-matrix';

/**
 * SimulatedDistanceAdapter (IF-DIST, SDD 5.6.6): the distance_entry table built by ALG-09 from the
 * simulated road network, cached in memory by DistanceMatrixService. A point without its full set of
 * pairs is listed as missing (ERR-DATA-02) and left out; it is never an error.
 */
@Injectable()
export class SimulatedDistanceAdapter implements DistanceProvider {
  constructor(private readonly distances: DistanceMatrixService) {}

  async matrix(pointIds: string[]): Promise<DistanceMatrix> {
    return selectMatrix(await this.distances.entries(), pointIds);
  }
}
