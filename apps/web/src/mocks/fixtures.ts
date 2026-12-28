import { rawFixtures } from '@venzini/sample-data/fixtures';
import { Fixtures, HistoryFixture } from '@venzini/sample-data';

/** The SDD 7.2 fixtures, checked against the contracts once at start (SDD 7.1). */
export const fixtures: Fixtures = Fixtures.parse(rawFixtures);
/** The resources and trips of the days before 01 Nov, from the data set of the API's seed. */
export const history: HistoryFixture = HistoryFixture.parse(rawFixtures.history);
