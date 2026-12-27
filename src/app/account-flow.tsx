"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import type { Session } from "@supabase/supabase-js";
import {
  ALLERGENS,
  DIET_TYPES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietType,
} from "@/types/catalog";
import {
  AccountInputValidationError,
  parseAccountProfile,
  parseLoginCredentials,
  parseSignupCredentials,
  type AccountProfile,
} from "@/lib/account-profile";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const dietLabels: Record<DietType, string> = {
  veg: "Vegetarian",
  nonveg: "Non-vegetarian",
  jain: "Jain",
};

const allergenLabels: Record<Allergen, string> = {
  dairy: "Dairy",
  egg: "Egg",
  gluten: "Gluten",
  peanut: "Peanut",
  shellfish: "Shellfish",
  soy: "Soy",
  tree_nut: "Tree nuts",
};

type AccountState =
  | { status: "loading" }
  | { status: "signed-out" }
  | {
      status: "signed-in";
      session: Session;
      profile: AccountProfile | null;
    }
  | { status: "error"; message: string };

export interface AccountContext {
  status: AccountState["status"];
  email: string | null;
  accessToken: string | null;
  profile: AccountProfile | null;
  openAccount: () => void;
  signOut: () => Promise<void>;
}

interface AccountFlowProps {
  children: (account: AccountContext) => ReactNode;
}

async function fetchProfile(session: Session): Promise<AccountProfile | null> {
  const response = await fetch("/api/profile", {
    headers: { Authorization: `Bearer ${session.access_token}` },
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : "Your profile could not be loaded.";
    throw new Error(message);
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("profile" in payload)
  ) {
    throw new Error("The profile service returned an invalid response.");
  }
  return payload.profile === null ? null : parseAccountProfile(payload.profile);
}

export default function AccountFlow({ children }: AccountFlowProps) {
  const [account, setAccount] = useState<AccountState>({ status: "loading" });
  const [accountOpen, setAccountOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState("");

  const acceptSession = useCallback(async (session: Session) => {
    setAccount({ status: "loading" });
    setFormError("");
    try {
      const profile = await fetchProfile(session);
      setAccount({ status: "signed-in", session, profile });
      if (!profile) {
        setAccountOpen(true);
      }
    } catch (error) {
      setAccount({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Your profile could not be loaded.",
      });
      setAccountOpen(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let latestRequest = 0;
    let unsubscribe: (() => void) | undefined;

    const resolveSession = (session: Session | null) => {
      const requestId = ++latestRequest;
      if (!session) {
        setAccount({ status: "signed-out" });
        return;
      }
      setAccount({ status: "loading" });
      void fetchProfile(session).then(
        (profile) => {
          if (active && requestId === latestRequest) {
            setAccount({ status: "signed-in", session, profile });
            if (!profile) {
              setAccountOpen(true);
            }
          }
        },
        (error: unknown) => {
          if (active && requestId === latestRequest) {
            setAccount({
              status: "error",
              message:
                error instanceof Error
                  ? error.message
                  : "Your profile could not be loaded.",
            });
            setAccountOpen(true);
          }
        },
      );
    };

    void Promise.resolve()
      .then(() => {
        const client = getSupabaseBrowserClient();
        const { data } = client.auth.onAuthStateChange((event, session) => {
          if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
            resolveSession(session);
          } else if (event === "SIGNED_OUT") {
            latestRequest += 1;
            setAccount({ status: "signed-out" });
            setAccountOpen(false);
          } else if (event === "TOKEN_REFRESHED" && session) {
            setAccount((current) =>
              current.status === "signed-in"
                ? { ...current, session }
                : current,
            );
          }
        });
        unsubscribe = () => data.subscription.unsubscribe();
      })
      .catch((error: unknown) => {
        if (active) {
          setAccount({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Supabase authentication is not configured.",
          });
        }
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  async function authenticate(
    event: FormEvent<HTMLFormElement>,
    mode: "login" | "signup",
  ) {
    event.preventDefault();
    setFormError("");
    setNotice("");
    setAuthBusy(true);
    const formData = new FormData(event.currentTarget);

    try {
      const credentials =
        mode === "signup"
          ? parseSignupCredentials({
              email: formData.get("email"),
              password: formData.get("password"),
              confirmPassword: formData.get("confirmPassword"),
            })
          : parseLoginCredentials({
              email: formData.get("email"),
              password: formData.get("password"),
            });
      const client = getSupabaseBrowserClient();
      const result =
        mode === "signup"
          ? await client.auth.signUp({
              email: credentials.email,
              password: credentials.password,
              options: { emailRedirectTo: window.location.origin },
            })
          : await client.auth.signInWithPassword(credentials);
      if (result.error) {
        throw new Error(result.error.message);
      }
      if (result.data.session) {
        await acceptSession(result.data.session);
      } else if (mode === "signup") {
        setNotice("Check your email to confirm your account, then sign in.");
      } else {
        throw new Error("Sign-in completed without an active session.");
      }
    } catch (error) {
      setFormError(
        error instanceof AccountInputValidationError ||
          error instanceof Error
          ? error.message
          : "Your account request could not be completed.",
      );
    } finally {
      setAuthBusy(false);
    }
  }

  async function saveProfile(
    event: FormEvent<HTMLFormElement>,
    input: unknown,
  ) {
    event.preventDefault();
    if (account.status !== "signed-in" || saveBusy) {
      return;
    }

    setSaveBusy(true);
    setSaveError("");
    try {
      const profile = parseAccountProfile(input);
      const response = await fetch("/api/profile", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${account.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(profile),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message =
          typeof payload === "object" &&
          payload !== null &&
          "error" in payload &&
          typeof payload.error === "string"
            ? payload.error
            : "Your profile could not be saved.";
        throw new Error(message);
      }
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("profile" in payload)
      ) {
        throw new Error("The profile service returned an invalid response.");
      }
      const savedProfile = parseAccountProfile(payload.profile);
      setAccount({
        status: "signed-in",
        session: account.session,
        profile: savedProfile,
      });
      setAccountOpen(false);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Your profile could not be saved.",
      );
    } finally {
      setSaveBusy(false);
    }
  }

  async function signOut() {
    try {
      const { error } = await getSupabaseBrowserClient().auth.signOut();
      if (error) {
        throw new Error(error.message);
      }
      setAccount({ status: "signed-out" });
      setAccountOpen(false);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "You could not be signed out.",
      );
      setAccountOpen(true);
    }
  }

  async function retryAccount() {
    try {
      const { data, error } =
        await getSupabaseBrowserClient().auth.getSession();
      if (error) {
        throw new Error(error.message);
      }
      if (data.session) {
        await acceptSession(data.session);
      } else {
        setAccount({ status: "signed-out" });
      }
    } catch (error) {
      setAccount({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Your account could not be checked.",
      });
    }
  }

  const context: AccountContext = {
    status: account.status,
    email:
      account.status === "signed-in"
        ? account.session.user.email ?? null
        : null,
    accessToken:
      account.status === "signed-in"
        ? account.session.access_token
        : null,
    profile: account.status === "signed-in" ? account.profile : null,
    openAccount: () => {
      setFormError("");
      setNotice("");
      setAccountOpen(true);
    },
    signOut,
  };

  return (
    <>
      <div className="account-app-content" hidden={accountOpen}>
        {children(context)}
      </div>
      {accountOpen && (
        <AccountScreen
          key={
            account.status === "signed-in"
              ? account.profile
                ? "profile"
                : "setup"
              : account.status
          }
          account={account}
          authBusy={authBusy}
          formError={formError}
          notice={notice}
          saveBusy={saveBusy}
          saveError={saveError}
          onAuthenticate={authenticate}
          onClose={() => setAccountOpen(false)}
          onSave={saveProfile}
          onRetry={() => void retryAccount()}
        />
      )}
    </>
  );
}

interface AccountScreenProps {
  account: AccountState;
  authBusy: boolean;
  formError: string;
  notice: string;
  saveBusy: boolean;
  saveError: string;
  onAuthenticate: (
    event: FormEvent<HTMLFormElement>,
    mode: "login" | "signup",
  ) => void;
  onClose: () => void;
  onSave: (event: FormEvent<HTMLFormElement>, input: unknown) => void;
  onRetry: () => void;
}

function AccountScreen({
  account,
  authBusy,
  formError,
  notice,
  saveBusy,
  saveError,
  onAuthenticate,
  onClose,
  onSave,
  onRetry,
}: AccountScreenProps) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const profile =
    account.status === "signed-in" ? account.profile : null;
  const [address, setAddress] = useState(profile?.address ?? "");
  const [city, setCity] = useState<(typeof RESTAURANT_CITIES)[number]>(
    profile?.city ?? "Bengaluru",
  );
  const [diet, setDiet] = useState<DietType>(profile?.diet ?? "veg");
  const [allergens, setAllergens] = useState<Allergen[]>(
    profile?.allergens ?? [],
  );
  const [budget, setBudget] = useState(
    profile ? String(profile.budget) : "500",
  );
  const hasProfile =
    account.status === "signed-in" && account.profile !== null;
  const requiresProfile =
    account.status === "signed-in" && account.profile === null;

  function submitProfile(event: FormEvent<HTMLFormElement>) {
    const formData = new FormData(event.currentTarget);
    onSave(event, {
      address,
      allergens,
      budget: Number(formData.get("budget")),
      city,
      diet,
    });
  }

  function toggleAllergen(allergen: Allergen) {
    setAllergens((current) =>
      current.includes(allergen)
        ? current.filter((item) => item !== allergen)
        : [...current, allergen],
    );
  }

  return (
    <div className="account-overlay">
      <section
        className="account-layout"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-title"
      >
        <aside className="account-story">
          <Link className="account-brand" href="/">
            Twiggy Genie
          </Link>
          <div className="account-story-art" aria-hidden="true">
            <svg viewBox="0 0 280 240">
              <path d="M47 197C113 171 160 116 221 40" />
              <path d="M95 164C58 166 37 146 43 112c34 2 54 20 52 52Z" />
              <path d="M145 122c-5-35 14-58 51-66 5 36-14 58-51 66Z" />
              <path d="M121 149c20 1 37 12 44 34-22 9-43 2-54-17" />
              <circle cx="219" cy="190" r="22" />
              <path d="M219 167c-7-10-2-20 9-25 2 11-1 19-9 25Z" />
            </svg>
          </div>
          <div className="account-story-copy">
            <h1 id="account-title">
              Better bites,
              <br />
              made personal.
            </h1>
            <p>
              Save the details that help Twiggy find food that feels right for
              you.
            </p>
          </div>
          <p className="account-story-foot">
            Your food choices stay with your account.
          </p>
        </aside>

        <div className="account-form-side">
          <div className="account-form-heading">
            {hasProfile && (
              <button
                className="account-close"
                type="button"
                onClick={onClose}
              >
                Back to Twiggy
              </button>
            )}
            <p className="account-step">
              {account.status === "signed-in"
                ? "Your food profile"
                : "Your Twiggy account"}
            </p>
            <h2>
              {account.status === "loading"
                ? "Checking your account"
                : account.status === "error"
                  ? "We couldn’t load your profile"
                  : account.status === "signed-in"
                    ? hasProfile
                      ? "Your details"
                      : "Start with what matters"
                    : mode === "signup"
                      ? "Make it yours"
                      : "Welcome back"}
            </h2>
            <p>
              {account.status === "signed-in"
                ? `Saved for ${account.session.user.email ?? "your account"}`
                : mode === "signup"
                  ? "Create an account to keep your food preferences in one place."
                  : "Sign in to pick up where you left off."}
            </p>
          </div>

          {account.status === "loading" && (
            <p className="account-status" role="status">
              Loading your account…
            </p>
          )}

          {account.status === "error" && (
            <div className="account-alert" role="alert">
              <p>{account.message}</p>
              <button
                className="account-secondary-button"
                type="button"
                onClick={onRetry}
              >
                Try again
              </button>
            </div>
          )}

          {account.status === "signed-out" && (
            <>
              <div className="account-mode-switch" role="group" aria-label="Account action">
                <button
                  type="button"
                  aria-pressed={mode === "signup"}
                  disabled={authBusy}
                  onClick={() => setMode("signup")}
                >
                  Create account
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "login"}
                  disabled={authBusy}
                  onClick={() => setMode("login")}
                >
                  Sign in
                </button>
              </div>
              <form
                className="account-form"
                onSubmit={(event) => onAuthenticate(event, mode)}
              >
                <label>
                  Email
                  <input
                    autoComplete="email"
                    autoFocus
                    name="email"
                    required
                    type="email"
                    maxLength={320}
                    placeholder="you@example.com"
                  />
                </label>
                <label>
                  Password
                  <input
                    autoComplete={
                      mode === "signup" ? "new-password" : "current-password"
                    }
                    name="password"
                    required
                    type="password"
                    minLength={8}
                    maxLength={128}
                  />
                </label>
                {mode === "signup" && (
                  <label>
                    Confirm password
                    <input
                      autoComplete="new-password"
                      name="confirmPassword"
                      required
                      type="password"
                      minLength={8}
                      maxLength={128}
                    />
                  </label>
                )}
                {formError && (
                  <p className="account-error" role="alert">
                    {formError}
                  </p>
                )}
                {notice && (
                  <p className="account-notice" role="status">
                    {notice}
                  </p>
                )}
                <button
                  className="account-primary-button"
                  type="submit"
                  disabled={authBusy}
                >
                  {authBusy
                    ? mode === "signup"
                      ? "Creating account…"
                      : "Signing in…"
                    : mode === "signup"
                      ? "Create account"
                      : "Sign in"}
                </button>
                <p className="account-form-note">
                  {mode === "signup"
                    ? "Use at least 8 characters for your password."
                    : "Your account is protected by Supabase authentication."}
                </p>
              </form>
              {!requiresProfile && (
                <button className="account-dismiss" type="button" onClick={onClose}>
                  Continue browsing without signing in
                </button>
              )}
            </>
          )}

          {account.status === "signed-in" && (
            <form className="profile-form" onSubmit={submitProfile}>
              {formError && (
                <p className="account-error" role="alert">
                  {formError}
                </p>
              )}
              <label className="profile-field">
                Delivery address
                <textarea
                  autoFocus
                  autoComplete="street-address"
                  maxLength={500}
                  required
                  rows={3}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="Flat, building, street and area"
                />
              </label>
              <label className="profile-field">
                Home city
                <select
                  required
                  value={city}
                  onChange={(event) => {
                    const selected = RESTAURANT_CITIES.find(
                      (option) => option === event.target.value,
                    );
                    if (selected) {
                      setCity(selected);
                    }
                  }}
                >
                  {RESTAURANT_CITIES.map((option) => (
                    <option value={option} key={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="profile-diet-fieldset">
                <legend>Diet</legend>
                <div className="profile-diet-options">
                  {DIET_TYPES.map((option) => (
                    <label
                      className={`profile-diet-option${diet === option ? " is-selected" : ""}`}
                      key={option}
                    >
                      <input
                        checked={diet === option}
                        name="diet"
                        onChange={() => setDiet(option)}
                        type="radio"
                        value={option}
                      />
                      {dietLabels[option]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="profile-allergens">
                <legend>Allergens to avoid</legend>
                <div className="profile-allergen-options">
                  {ALLERGENS.map((option) => (
                    <label className="profile-allergen-option" key={option}>
                      <input
                        checked={allergens.includes(option)}
                        onChange={() => toggleAllergen(option)}
                        type="checkbox"
                        value={option}
                      />
                      {allergenLabels[option]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="profile-field">
                Default budget per dish (₹)
                <input
                  name="budget"
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  required
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </label>
              {saveError && (
                <p className="account-error" role="alert">
                  {saveError}
                </p>
              )}
              <button
                className="account-primary-button"
                type="submit"
                disabled={saveBusy}
              >
                {saveBusy
                  ? "Saving profile…"
                  : hasProfile
                    ? "Save changes"
                    : "Save profile"}
              </button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
