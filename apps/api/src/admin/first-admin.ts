// The first administrator of a database without the demo data (docs/installation-guide.md). One command, with the
// rights of the API only: it works while there is no active administrator, and never again after that.
//   Docker:       docker compose exec api node dist/admin/first-admin.js
//   Development:  pnpm create-admin
// It asks for the name, the login and the password (hidden, twice). For a script: --name and --login, and the
// password on the standard input. The password is never an argument, never shown and never logged.
import { createInterface } from 'node:readline';
import { type Readable, Writable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { Logger } from '@nestjs/common';
import { CreateUserRequest, formatMessage, toValidationFailure } from '@venzini/contracts';
import { PasswordHasher } from '../auth/password-hasher';
import { ConfigError, getConfig } from '../core/config/config';
import { DatabaseUnavailableError, PrismaService } from '../core/prisma/prisma.service';
import { isDuplicateLogin, UserRepository } from './user.repository';

const USAGE =
  'Usage: first-admin [--name "Full Name"] [--login login]. The password is never an argument: it is asked, or ' +
  'read from the standard input.';

/** Why no account was made; its message is for the person at the keyboard. */
export class FirstAdminRefused extends Error {}

export interface Terminal {
  input: Readable & { isTTY?: boolean };
  output: Writable;
}

interface Answers {
  full_name: string;
  login: string;
  password: string;
}

/** The message never repeats what was typed: it could be a password. */
function readArguments(argv: string[]): { name?: string; login?: string } {
  try {
    return parseArgs({
      args: argv,
      options: { name: { type: 'string' }, login: { type: 'string' } },
    }).values;
  } catch {
    throw new FirstAdminRefused(USAGE);
  }
}

/** Asks at the keyboard what is not given. Everything typed is invisible, except the answer to a visible question. */
async function ask(
  { input, output }: Terminal,
  given: { name?: string; login?: string },
): Promise<Answers> {
  let visible = false;
  const screen = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (visible) output.write(chunk);
      done();
    },
  });
  const keyboard = createInterface({ input, output: screen, terminal: true, historySize: 0 });
  const question = (label: string, secret = false) =>
    new Promise<string>((resolve, reject) => {
      keyboard.once('close', () => reject(new FirstAdminRefused('Stopped.')));
      visible = true;
      keyboard.question(label, (answer) => {
        // At once: what follows in the same paste is not shown.
        visible = false;
        if (secret) output.write('\n');
        resolve(answer);
      });
      visible = !secret;
    });
  try {
    const full_name = given.name ?? (await question('Full name: '));
    const login = given.login ?? (await question('Login: '));
    const password = await question('Password (at least 10 characters, not shown): ', true);
    if (password !== (await question('The same password again: ', true)))
      throw new FirstAdminRefused('The two passwords are not the same.');
    return { full_name, login, password };
  } finally {
    keyboard.close();
  }
}

/** For a script: the password is the only line of the standard input. */
async function readInput(
  input: Readable,
  { name, login }: { name?: string; login?: string },
): Promise<Answers> {
  if (name === undefined || login === undefined)
    throw new FirstAdminRefused(`--name and --login are needed without a keyboard. ${USAGE}`);
  const password = (await text(input)).replace(/^\uFEFF/, '').replace(/\r?\n$/, '');
  if (/[\r\n]/.test(password))
    throw new FirstAdminRefused('The standard input must hold one line, the password.');
  return { full_name: name, login, password };
}

/** Makes the account and gives its login, or throws FirstAdminRefused and changes nothing. */
export async function createFirstAdmin(
  argv: string[],
  terminal: Terminal,
  users: UserRepository,
  hasher: PasswordHasher,
): Promise<string> {
  const given = readArguments(argv);
  const refuseSecond = (exists: boolean) => {
    if (exists)
      throw new FirstAdminRefused(
        'There is already an active administrator, who can add accounts on the Users page.',
      );
  };
  refuseSecond(await users.hasActiveAdmin());

  const answers = terminal.input.isTTY
    ? await ask(terminal, given)
    : await readInput(terminal.input, given);
  // The rules of the Users page (API-04).
  const account = CreateUserRequest.safeParse({ ...answers, role: 'admin' });
  if (!account.success) {
    const { code, params } = toValidationFailure(account.error);
    throw new FirstAdminRefused(formatMessage(code, params));
  }
  const { password, ...row } = account.data;
  const password_hash = await hasher.hash(password);
  try {
    // Under the lock of the account changes: of two commands at the same moment, the second one finds the first.
    const created = await users.inChangeTransaction(async (tx) => {
      refuseSecond(await users.hasActiveAdmin(tx));
      return users.create({ ...row, password_hash }, tx);
    });
    return created.login;
  } catch (error) {
    if (isDuplicateLogin(error))
      throw new FirstAdminRefused(formatMessage('ERR-VAL-03', { item: 'login' }));
    throw error;
  }
}

/** What went wrong, in one line. An unexpected error shows its code only: its text could hold the account. */
export function reasonOf(error: unknown): string {
  if (
    error instanceof FirstAdminRefused ||
    error instanceof ConfigError ||
    error instanceof DatabaseUnavailableError
  )
    return error.message;
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  return `Unexpected error (${String(code ?? name)}).`;
}

async function main(): Promise<void> {
  Logger.overrideLogger(false);
  const prisma = new PrismaService(getConfig());
  try {
    await prisma.onModuleInit();
    const login = await createFirstAdmin(
      process.argv.slice(2),
      { input: process.stdin, output: process.stdout },
      new UserRepository(prisma),
      new PasswordHasher(),
    );
    console.log(`The administrator "${login}" was created and can log in now.`);
  } finally {
    await prisma.onModuleDestroy();
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(`No administrator was created. ${reasonOf(error)}`);
    process.exitCode = 1;
  });
