import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { TurningTape } from "@/components/tape-art"
import { TextLink } from "@/components/text-link"
import { cn } from "@/lib/utils"

export const ERRORS: Record<string, string> = {
  RateLimit: "Too many attempts. Try again in an hour.",
  EmailSignin: "Couldn’t send a link right now. Try again later.",
  Verification: "That link expired or was already used. Request a new one.",
  AccessDenied: "That account can’t sign in here.",
  OAuthSignin: "Couldn’t sign in with Google. Try again.",
  OAuthCallbackError: "Couldn’t sign in with Google. Try again.",
  OAuthAccountNotLinked: "Couldn’t sign in with Google. Use an email link.",
}

/** Google’s mark, in its own colors, which its brand rules require on a sign-in button. */
function GoogleMark() {
  return (
    <svg data-icon="inline-start" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z" />
      <path fill="#FBBC05" d="M3.96 10.71A5.4 5.4 0 0 1 3.68 9c0-.59.1-1.17.28-1.71V4.96H.96a9 9 0 0 0 0 8.08l3-2.33Z" />
      <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z" />
    </svg>
  )
}

/** shadcn login-05, wired to Auth.js sign-in. `csrf` is null until the token loads. */
export function LoginForm({ csrf, google = false, legal = false, unavailable, error, callbackUrl = "/", className, ...props }: { csrf: string | null; google?: boolean; legal?: boolean; unavailable: boolean; error?: string | null; callbackUrl?: string } & React.ComponentProps<"div">) {
  return (
    <div className={cn("flex flex-col gap-8", className)} {...props}>
      <form action="/api/auth/signin/email" method="POST">
        <input type="hidden" name="csrfToken" value={csrf ?? ""} />
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <FieldGroup className="gap-6">
          <div className="flex flex-col items-center gap-3 text-center">
            {/* Not a link: the home page sends a signed-out person straight back here. The heading under it says Tape. */}
            <TurningTape />
            {/* oxlint-disable-next-line react/forbid-elements -- a sign-in card, not a page */}
            <h1 className="text-2xl font-semibold tracking-tight">Sign in to Tape</h1>
            <FieldDescription>
              {google ? "Use your email or your Google account." : "We’ll email you a sign-in link."}
            </FieldDescription>
          </div>
          {unavailable ? (
            <div role="alert" className="flex flex-col items-center gap-3 text-center text-sm">
              <p>Sign-in is unavailable. Try again.</p>
              <Button type="button" variant="outline" onClick={() => location.reload()}>Try again</Button>
            </div>
          ) : (
            <>
              {error && <p role="alert" className="text-center text-sm text-destructive">{ERRORS[error] ?? "Couldn’t send a link. Check the address."}</p>}
              <Field>
                <FieldLabel htmlFor="email">Email</FieldLabel>
                <Input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required />
              </Field>
              <Field>
                <Button type="submit" disabled={!csrf}>Email me a link</Button>
              </Field>
              {google && (
                <>
                  <FieldSeparator className="*:data-[slot=separator]:h-px *:data-[slot=field-separator-content]:bg-muted">Or</FieldSeparator>
                  <Field>
                    {/* The same form and token, sent to Google instead. It asks for no email address. */}
                    {/* icon-ok: Google's brand rules require its mark */}
                    <Button type="submit" variant="outline" disabled={!csrf} formAction="/api/auth/signin/google" formNoValidate><GoogleMark />Continue with Google</Button>
                  </Field>
                </>
              )}
            </>
          )}
        </FieldGroup>
      </form>
      {legal && (
        <FieldDescription className="text-center text-balance">
          By continuing, you agree to the <TextLink href="/terms">Terms</TextLink> and <TextLink href="/privacy">Privacy Policy</TextLink>.
        </FieldDescription>
      )}
    </div>
  )
}
