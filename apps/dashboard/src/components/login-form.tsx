import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { TapeLogo } from "@/components/tape-logo"
import { cn } from "@/lib/utils"

export const ERRORS: Record<string, string> = {
  RateLimit: "Too many attempts. Try again in an hour.",
  EmailSignin: "Couldn’t send a link right now. Try again later.",
  Verification: "That link expired or was already used. Request a new one.",
}

/** shadcn login-05, wired to Auth.js email sign-in. `csrf` is null until the token loads. */
export function LoginForm({ csrf, unavailable, error, callbackUrl = "/", className, ...props }: { csrf: string | null; unavailable: boolean; error?: string | null; callbackUrl?: string } & React.ComponentProps<"div">) {
  return (
    <div className={cn("flex flex-col gap-8", className)} {...props}>
      <form action="/api/auth/signin/email" method="POST">
        <input type="hidden" name="csrfToken" value={csrf ?? ""} />
        <input type="hidden" name="callbackUrl" value={callbackUrl} />
        <FieldGroup className="gap-6">
          <div className="flex flex-col items-center gap-3 text-center">
            {/* link-ok: the logo */}
            <a href="/" className="flex flex-col items-center gap-2 rounded-md font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <TapeLogo className="size-14" />
              <span className="sr-only">Tape</span>
            </a>
            {/* oxlint-disable-next-line react/forbid-elements -- a sign-in card, not a page */}
            <h1 className="text-2xl font-semibold tracking-tight">Sign in to Tape</h1>
            <FieldDescription>
              We’ll email you a sign-in link.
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
            </>
          )}
        </FieldGroup>
      </form>
    </div>
  )
}
