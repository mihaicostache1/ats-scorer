"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Clock, Loader2 } from "lucide-react";

import { AuthCard, FormError, useRedirectWhenAuthenticated } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { useSession } from "@/providers/session-provider";

const loginSchema = z.object({
  email: z.string().min(1, "Enter your email").email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});
type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const status = useRedirectWhenAuthenticated();
  const { signIn } = useSession();
  // Sent here by the "session ended" page.
  const sessionEnded = useSearchParams().get("reason") === "expired";
  const [formError, setFormError] = React.useState<string | null>(null);

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: LoginValues) => {
    setFormError(null);
    const result = await signIn(values);
    if (!result.ok) {
      setFormError(result.failure.message);
      form.resetField("password");
    }
    // On success the session changes and useRedirectWhenAuthenticated navigates away.
  };

  const busy = form.formState.isSubmitting || status === "authenticated";

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back. Enter your details to continue."
      footer={
        <>
          New to ATS Scorer?{" "}
          <Link href="/register" className="text-link font-medium hover:underline">
            Create an organization
          </Link>
        </>
      }
    >
      {sessionEnded && (
        <p
          role="status"
          className="border-warning/30 bg-warning-soft text-foreground mb-4 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm"
        >
          <Clock className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>Your session ended. Sign in again and you&apos;ll go back to where you were.</span>
        </p>
      )}
      <Form {...form}>
        <form method="post" onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    error={!!form.formState.errors.email}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Password</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    error={!!form.formState.errors.password}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormError message={formError} />

          <Button type="submit" className="w-full" size="lg" disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </Form>
    </AuthCard>
  );
}
