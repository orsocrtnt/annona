"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { useSearchParams } from "next/navigation";
import type { UseFormReturn } from "react-hook-form";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { FormField } from "@/components/ui/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from "@/lib/validations/auth";
import type {
  LoginInput,
  ForgotPasswordInput,
  ResetPasswordInput,
} from "@/lib/validations/auth";
import { clearPendingCredentials } from "@/lib/storage/pending-credentials";
import { useRouter } from "next/navigation";
import { AuthShell } from "@/features/auth/auth-shell";
import { BackToHomeLink } from "@/features/auth/back-to-home-link";
import type { LoginContext } from "@/features/auth/login-space";
import { useApplyLoginSession } from "@/features/auth/login-session";
import { AUTH_TIMEOUT_MESSAGE, RequestTimeoutError, requestJsonWithTimeout } from "@/features/auth/request-timeout";
import { createSubmitGuard } from "@/features/auth/submit-guard";
import { GoogleButton, GoogleDivider } from "@/features/auth/google-button";
import { loginNotice } from "@/features/auth/login-notice";
import { signupConfirmationPath } from "@/features/auth/signup-confirmation";
import { releaseDemoOnLogout } from "@/lib/demo/demo-logout";

type AuthMode = "login" | "forgot-password" | "reset-password";
type PasswordLink =
  | { tokenHash: string; type: "invite" | "recovery" }
  | { accessToken: string; refreshToken: string; type: "invite" | "recovery" };

function LoginEmailPrefill({ form }: { form: UseFormReturn<LoginInput> }) {
  const searchParams = useSearchParams();

  useEffect(() => {
    const email = searchParams.get("email");
    if (email) form.setValue("email", email);
  }, [searchParams, form]);

  return null;
}

/** AUTH-GOOGLE : message au retour de Google ou d'un lien de confirmation (`?google=`, `?confirmation=`). */
function LoginNoticeAlert() {
  const searchParams = useSearchParams();
  const notice = loginNotice(searchParams);
  if (!notice) return null;
  return (
    <Alert variant={notice.variant} className="mt-6">
      <AlertDescription>
        {notice.message}
        {notice.signupLink && (
          <>
            {" "}
            <Link href="/inscription" className="font-medium underline underline-offset-2">
              Vous êtes un fournisseur ? Créez votre compte.
            </Link>
          </>
        )}
      </AlertDescription>
    </Alert>
  );
}

interface AuthFormProps {
  mode: AuthMode;
  loginContext?: LoginContext;
  /** VITRINE-2 : une démo est encore ouverte dans ce navigateur ; elle est rendue avant la vraie connexion. */
  demoActive?: boolean;
}

/** Champs de la connexion : 52 px de haut, bordure contrastée (3:1) en Light comme en Dark. */
const loginInputClass =
  "h-[52px] rounded-[14px] border-[#85858f] bg-card px-4 text-base dark:border-input";

export function AuthForm({ mode, loginContext = "company", demoActive = false }: AuthFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const router = useRouter();
  const applyLoginSession = useApplyLoginSession();
  const [passwordLink, setPasswordLink] = useState<PasswordLink | null>(null);
  const linkRead = useRef(false);
  const [loginGuard] = useState(createSubmitGuard);

  // Retour arrière depuis l'espace (bfcache) : le formulaire redevient utilisable.
  useEffect(() => {
    const release = (event: PageTransitionEvent) => {
      if (event.persisted) loginGuard.release();
    };
    window.addEventListener("pageshow", release);
    return () => window.removeEventListener("pageshow", release);
  }, [loginGuard]);
  const [completingLink, setCompletingLink] = useState(false);
  const [confirmingSignup, setConfirmingSignup] = useState(false);

  useEffect(() => {
    if (mode !== "reset-password") return;
    const readLink = () => {
      if (!window.location.hash && linkRead.current) return;
      linkRead.current = true;
      const params = new URLSearchParams(window.location.hash.slice(1));
      const tokenHash = params.get("token_hash");
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      const type = params.get("type");
      // Le fragment n'est pas envoyé au serveur ; le retirer de l'historique après lecture.
      window.history.replaceState(null, "", window.location.pathname);
      setSuccess(null);
      // AUTH-GOOGLE : confirmation d'une inscription, aucun mot de passe à choisir ici.
      const confirmationPath = signupConfirmationPath(params);
      if (confirmationPath) {
        setPasswordLink(null);
        setError(null);
        setConfirmingSignup(true);
        window.location.replace(confirmationPath);
        return;
      }
      if (tokenHash && (type === "invite" || type === "recovery")) {
        setPasswordLink({ tokenHash, type });
        setError(null);
      } else if (accessToken && refreshToken && (type === "invite" || type === "recovery")) {
        setPasswordLink({ accessToken, refreshToken, type });
        setError(null);
      } else {
        setPasswordLink(null);
        setError("Lien manquant ou invalide. Demandez un nouveau lien.");
      }
    };
    if (!linkRead.current || window.location.hash) readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, [mode]);

  const isClient = loginContext === "client";
  const isDriver = loginContext === "driver";
  const isInvitedUser = isClient || isDriver;

  const loginForm = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const forgotForm = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const resetForm = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  const onLogin = async (data: LoginInput) => {
    // Double clic : une seule requête à la fois ; après un succès, la navigation est en cours.
    if (!loginGuard.tryAcquire()) return;
    try {
      await submitLogin(data);
    } catch (caught) {
      loginGuard.release();
      setError(caught instanceof RequestTimeoutError ? AUTH_TIMEOUT_MESSAGE : "Connexion interrompue. Vérifiez votre réseau puis réessayez.");
    }
  };

  const submitLogin = async (data: LoginInput) => {
    setError(null);
    const normalizedEmail = data.email.trim().toLowerCase();
    // VITRINE-2 : la démo encore ouverte est rendue (et remise à neuf) avant d'ouvrir la session du vrai compte.
    if (demoActive) await releaseDemoOnLogout(null);
    const res = await requestJsonWithTimeout("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: normalizedEmail,
        password: data.password,
      }),
    });
    const json = res.json;
    if (json === null) {
      // Réponse illisible (page HTML d'un 502/504, coupure) : message maîtrisé, nouvel essai possible.
      loginGuard.release();
      setError("Service de connexion momentanément indisponible. Réessayez dans quelques instants.");
      return;
    }
    if (!res.ok) {
      loginGuard.release();
      setError(json.error ?? "Email ou mot de passe incorrect.");
      return;
    }
    const requestedRedirect = new URLSearchParams(window.location.search).get("redirect");
    const destination = await applyLoginSession(json, requestedRedirect);
    // Succès : la garde reste fermée pendant la navigation ; elle ne se rouvre qu'au retour arrière (pageshow).
    loginGuard.hold();
    router.push(destination);
  };

  const onForgotPassword = async (data: ForgotPasswordInput) => {
    setError(null);
    try {
      const res = await requestJsonWithTimeout("/api/auth/password-recovery", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      if (!res.ok) { setError(res.json?.error ?? "Envoi indisponible."); return; }
      setSuccess("Si cette adresse peut recevoir un lien, un e-mail sera envoyé.");
    } catch (caught) { setError(caught instanceof RequestTimeoutError ? AUTH_TIMEOUT_MESSAGE : "Connexion interrompue. Réessayez plus tard."); }
  };

  const onResetPassword = async (data: ResetPasswordInput) => {
    setError(null);
    if (!passwordLink || completingLink) { setError("Demandez un nouveau lien ou attendez la fin de la demande."); return; }
    setCompletingLink(true);
    try {
      const res = await requestJsonWithTimeout("/api/auth/password-link", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, ...passwordLink }),
      });
      const json = res.json ?? {};
      if (!res.ok) { setError(json.error ?? "Lien indisponible."); return; }
      setPasswordLink(null);
      resetForm.reset();
      clearPendingCredentials();
      if (json.redirectTo) {
        router.push(json.redirectTo);
        return;
      }
      setSuccess("Mot de passe enregistré. Vous pouvez vous connecter.");
    } catch (caught) { setError(caught instanceof RequestTimeoutError ? `${AUTH_TIMEOUT_MESSAGE}. Si le lien a été utilisé, demandez-en un nouveau.` : "Connexion interrompue. Si le lien a été utilisé, demandez-en un nouveau."); }
    finally { setCompletingLink(false); }
  };

  const loginLinks: Record<LoginContext, { forgot: string }> = {
    company: { forgot: "/forgot-password" },
    client: { forgot: "/forgot-password" },
    driver: { forgot: "/forgot-password" },
  };

  const titles: Record<AuthMode, { title: string; subtitle: string }> = {
    login: {
      title: isClient ? "Espace client" : isDriver ? "Espace livreur" : "Connexion",
      subtitle: isClient
        ? "Suivez vos commandes et livraisons en temps réel"
        : isDriver
          ? "Accédez à votre tournée du jour et à la navigation"
          : "Entreprise, client, livreur ou administrateur : votre espace s’ouvre tout seul.",
    },
    "forgot-password": {
      title: "Mot de passe oublié",
      subtitle: "Nous vous enverrons un lien de réinitialisation",
    },
    "reset-password": {
      title: "Nouveau mot de passe",
      subtitle: "Choisissez un nouveau mot de passe pour votre compte",
    },
  };

  const heading = confirmingSignup
    ? { title: "Confirmation de votre adresse", subtitle: "Votre espace s’ouvre dans un instant." }
    : titles[mode];

  return (
    <AuthShell>
        <div className="w-full max-w-[420px] animate-slide-up motion-reduce:animate-none">
          {/* VITRINE-4 : même flèche que sur le choix des comptes de la démo, vers la vitrine. */}
          {mode === "login" && <BackToHomeLink />}
          {mode === "login" && (
            <div className="mb-4 flex justify-center" aria-hidden>
              {/* Icône Annona (version claire ou sombre selon le thème). */}
              <span className="grid h-14 w-14 place-items-center rounded-[18px] bg-encre text-white shadow-sm ring-1 ring-border">
                <BrandMark size={38} />
              </span>
            </div>
          )}
          <h1 className={mode === "login" ? "text-balance text-center text-[clamp(32px,5.6vw,48px)] font-bold leading-[1.04] tracking-[-0.04em]" : "text-balance text-[clamp(26px,4.4vw,36px)] font-bold leading-[1.08] tracking-[-0.035em]"}>
            {heading.title}
          </h1>
          <p className={mode === "login" ? "mt-2.5 text-center text-text-secondary" : "mt-2 text-text-secondary"}>
            {heading.subtitle}
          </p>

          {isInvitedUser && mode === "login" && (
            <Alert variant="info" className="mt-5">
              <AlertDescription>
                La création de compte est réservée à votre administrateur. Utilisez votre e-mail et le mot de passe choisi lors de votre invitation, ou Google avec la même adresse.
              </AlertDescription>
            </Alert>
          )}

          {mode === "login" && (
            <Suspense fallback={null}>
              <LoginNoticeAlert />
            </Suspense>
          )}

          {error && (
            <Alert variant="destructive" className="mt-6">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {success && (
            <Alert variant="success" className="mt-6">
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          )}

          {mode === "reset-password" && !confirmingSignup && (
            <p className="mt-4 text-sm"><Link href={success ? "/login" : "/forgot-password"} className="text-brand underline underline-offset-2 hover:decoration-2">{success ? "Se connecter" : "Demander un nouveau lien"}</Link></p>
          )}

          {mode === "login" && (
            // method="post" : un envoi avant l'hydratation ne met jamais le mot de passe dans l'URL.
            <>
            <div className="mt-7 space-y-5">
              <GoogleButton intent="login" onError={setError} />
              <GoogleDivider />
            </div>
            <form method="post" onSubmit={loginForm.handleSubmit(onLogin)} className="mt-5 space-y-5" noValidate>
              <Suspense fallback={null}>
                <LoginEmailPrefill form={loginForm} />
              </Suspense>
              <FormField label="Email" error={loginForm.formState.errors.email?.message} required>
                <Input
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="vous@email.fr"
                  className={loginInputClass}
                  error={!!loginForm.formState.errors.email}
                  {...loginForm.register("email")}
                />
              </FormField>
              <FormField label="Mot de passe" error={loginForm.formState.errors.password?.message} required>
                <PasswordInput
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className={`${loginInputClass} pr-14`}
                  toggleClassName="right-1 h-11 w-11 rounded-[10px]"
                  error={!!loginForm.formState.errors.password}
                  {...loginForm.register("password")}
                />
              </FormField>
              <div className="-mt-2 flex justify-end">
                <Link href={loginLinks[loginContext].forgot} className="inline-flex min-h-11 items-center text-sm font-medium text-brand hover:underline max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center">
                  Mot de passe oublié ?
                </Link>
              </div>
              <Button type="submit" variant="brand" size="lg" className="h-[52px] w-full rounded-full text-base font-semibold" loading={loginForm.formState.isSubmitting}>
                Se connecter
              </Button>
            </form>
            {/* DEMO-1 : démo ouverte à tous, sans identifiants. Même dessin que « Continuer avec Google ». */}
            <Link
              href="/demo"
              className="mt-3 flex h-[52px] w-full items-center justify-center rounded-full border border-[#85858f] bg-card px-4 text-base font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Essayer la démo
            </Link>
            {loginContext === "company" && (
              <p className="mt-6 text-center text-sm text-text-secondary">
                Vous êtes un fournisseur ?{" "}
                <Link href="/inscription" className="inline-flex min-h-11 items-center font-medium text-brand hover:underline">
                  Créer votre compte
                </Link>
              </p>
            )}
            </>
          )}

          {mode === "forgot-password" && (
            <form onSubmit={forgotForm.handleSubmit(onForgotPassword)} className="mt-8 space-y-5">
              <FormField label="Email" error={forgotForm.formState.errors.email?.message} required>
                <Input type="email" placeholder="vous@entreprise.fr" {...forgotForm.register("email")} />
              </FormField>
              <Button type="submit" variant="brand" size="lg" className="w-full" loading={forgotForm.formState.isSubmitting}>
                Envoyer le lien
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                <Link href="/login" className="font-medium text-brand hover:underline max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center">
                  Retour à la connexion
                </Link>
              </p>
            </form>
          )}

          {mode === "reset-password" && !success && !confirmingSignup && (
            <form onSubmit={resetForm.handleSubmit(onResetPassword)} className="mt-8 space-y-5">
              <FormField label="Nouveau mot de passe" error={resetForm.formState.errors.password?.message} required>
                <PasswordInput
                  autoComplete="new-password"
                  placeholder="••••••••"
                  error={!!resetForm.formState.errors.password}
                  {...resetForm.register("password")}
                />
              </FormField>
              <FormField label="Confirmer le mot de passe" error={resetForm.formState.errors.confirmPassword?.message} required>
                <PasswordInput
                  autoComplete="new-password"
                  placeholder="••••••••"
                  error={!!resetForm.formState.errors.confirmPassword}
                  {...resetForm.register("confirmPassword")}
                />
              </FormField>
              <Button type="submit" variant="brand" size="lg" className="w-full" loading={resetForm.formState.isSubmitting} disabled={!passwordLink}>
                Mettre à jour le mot de passe
              </Button>
              <p className="text-center text-sm text-muted-foreground">
                <Link href="/login" className="font-medium text-brand hover:underline max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center">
                  Retour à la connexion
                </Link>
              </p>
            </form>
          )}
        </div>
    </AuthShell>
  );
}
