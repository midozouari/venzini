// Vitest setup of the unit tests: Nest's default console logger stays silent, so test output only shows
// test results (the API tests use the app's pino logger with LOG_LEVEL=silent instead).
import { Logger } from '@nestjs/common';

Logger.overrideLogger(false);
