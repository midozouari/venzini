// UI-01 Login (UC-01, FR-01): the app's navy canvas with the logo on a floating off-white card.
import { zodResolver } from '@hookform/resolvers/zod';
import { formatMessage, ROLE_HOME, type LoginResponse } from '@venzini/contracts';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useState, type ComponentProps } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { ApiError } from '@/api/client';
import { useLogin, useMe } from '@/api/hooks';
import { canOpen } from '@/app/routes';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/field';

// Same limits as the LoginRequest contract (API-01), with the SRS 14.2 wording.
const LoginForm = z.object({
  login: z
    .string()
    .trim()
    .min(1, formatMessage('ERR-VAL-01', { field: 'Login' }))
    .min(3, 'Login: must be at least 3 characters.')
    .max(40, 'Login: must be 40 characters or fewer.'),
  password: z
    .string()
    .min(1, formatMessage('ERR-VAL-01', { field: 'Password' }))
    .max(200, 'Password: must be 200 characters or fewer.'),
});
type LoginForm = z.infer<typeof LoginForm>;

/** Where a login leads: the page asked for before it (FR-01), if the role may open it, or home. */
const pageAfterLogin = (next: string | null, { user, home }: LoginResponse) =>
  next && canOpen(next.split('?')[0] ?? '', user.role) ? next : home;

/** Why the login failed, or that the session ended. */
function noticeOf(error: Error | null, expired: boolean): string | null {
  if (error instanceof ApiError) return error.message;
  if (error) return formatMessage('ERR-SYS-01', {}, 'unexpected');
  return expired ? formatMessage('ERR-AUTH-05') : null;
}

export function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const me = useMe();
  const login = useLogin();
  const form = useForm<LoginForm>({
    resolver: zodResolver(LoginForm),
    defaultValues: { login: '', password: '' },
  });

  // UI-01: focus on the first field.
  useEffect(() => form.setFocus('login'), [form]);

  // Already signed in (not just now): go home.
  if (me.data && login.isIdle) return <Navigate to={ROLE_HOME[me.data.user.role]} replace />;

  const onSubmit = form.handleSubmit((values) =>
    login.mutate(values, {
      onSuccess: (res) => void navigate(pageAfterLogin(params.get('next'), res), { replace: true }),
    }),
  );

  const notice = noticeOf(login.error, params.get('expired') === '1');

  return (
    <main className="relative flex min-h-full items-center justify-center overflow-hidden px-6 py-16">
      <div className="relative w-[460px] animate-in fade-in-0 slide-in-from-bottom-3 duration-500 ease-out">
        <div className="rounded-dialog border border-line bg-panel px-10 pb-10 pt-12 shadow-dialog">
          <img src="/logo.png" alt="Venzini" className="mx-auto h-auto w-full max-w-[340px]" />
          <p className="mt-6 text-center text-body text-muted">
            Fuel demand forecasting and delivery planning
          </p>

          <form noValidate onSubmit={onSubmit} className="mt-10 flex flex-col gap-5">
            <TextField
              label="Login"
              autoComplete="username"
              error={form.formState.errors.login?.message}
              {...form.register('login')}
            />
            <PasswordField
              error={form.formState.errors.password?.message}
              {...form.register('password')}
            />

            <div aria-live="assertive" role="alert" className="min-h-0">
              {notice ? (
                <p className="rounded-control bg-navy-tint px-4 py-3 text-body text-ink animate-in fade-in-0 duration-200">
                  {notice}
                </p>
              ) : null}
            </div>

            <Button type="submit" size="lg" className="w-full" disabled={login.isPending}>
              {login.isPending ? 'Signing in…' : 'Log in'}
            </Button>
          </form>
        </div>
        {__DEMO__ ? (
          <p className="mt-6 text-center text-caption text-on-navy">
            MVP prototype · fake sample data only
          </p>
        ) : null}
      </div>
    </main>
  );
}

/** The password, with a button that shows it. */
function PasswordField(props: Omit<ComponentProps<typeof TextField>, 'label'>) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      label="Password"
      type={shown ? 'text' : 'password'}
      autoComplete="current-password"
      trailing={
        <Button
          variant="quiet"
          size="icon"
          className="size-10"
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          onClick={() => setShown((v) => !v)}
        >
          {shown ? <EyeOff /> : <Eye />}
        </Button>
      }
      {...props}
    />
  );
}
