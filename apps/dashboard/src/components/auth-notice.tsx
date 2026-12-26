import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { TapeLogo } from "@/components/tape-logo"
import { ERRORS } from "@/components/login-form"

/** Result pages Auth.js redirects to after sending a link ("verify") or when sign-in fails ("error"). */
export function AuthNotice({ kind, error }: { kind: "verify" | "error"; error?: string | null }) {
  const verify = kind === "verify"
  return (
    <Framed>
      <Card className="w-full">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">{verify ? "Check your email" : "Couldn’t sign you in"}</CardTitle>
          <CardDescription>{verify ? "We sent you a sign-in link. It expires in 15 minutes." : (error && ERRORS[error]) || "Try again."}</CardDescription>
        </CardHeader>
        {verify && <CardContent className="text-center text-sm text-muted-foreground">Not there? Check spam or request a new link.</CardContent>}
        <CardFooter><Button className="w-full" variant={verify ? "outline" : "default"} render={<a href="/api/auth/signin" />}>Back to sign in</Button></CardFooter>
      </Card>
    </Framed>
  )
}

/** Asks before signing in from a link this browser did not request, and says whose account it opens. */
export function ConfirmSignIn({ link }: { link: URLSearchParams }) {
  return (
    <Framed>
      <Card className="w-full">
        <CardHeader className="text-center">
          <CardTitle className="text-xl">Finish signing in</CardTitle>
          <CardDescription>This link signs you in as <span className="font-medium wrap-anywhere text-foreground">{link.get("email")}</span>.</CardDescription>
        </CardHeader>
        <CardContent className="text-center text-sm text-muted-foreground">Not your address? Close this page.</CardContent>
        <CardFooter>
          <form method="post" action="/api/auth/confirm" className="w-full">
            {["email", "token", "callbackUrl"].map((name) => <input key={name} type="hidden" name={name} value={link.get(name) ?? ""} />)}
            <Button type="submit" className="w-full">Sign in</Button>
          </form>
        </CardFooter>
      </Card>
    </Framed>
  )
}

function Framed({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-6">
      {/* link-ok: the logo */}
      <a href="/" aria-label="Tape home" className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"><TapeLogo className="size-14" /></a>
      {children}
    </div>
  )
}
