"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  RESTAURANT_CITIES,
  SPICE_CATEGORY_LABELS,
  SPICE_CATEGORY_LEVELS,
  SPICE_CATEGORY_VALUES,
  type SpiceCategory,
  type RestaurantCity,
} from "@/types/catalog";
import {
  isRestaurantSearchResponse,
  type RestaurantSearchResponse,
} from "@/types/restaurant-search";
import {
  buildRestaurantSearchUrl,
  type SearchBudget,
} from "@/lib/restaurant-search-request";
import RestaurantSearchResults, {
  type RestaurantSearchState,
} from "./restaurant-search-results";
import ChatAgent from "./chat-agent";
import AccountFlow, { type AccountContext } from "./account-flow";

const cities = RESTAURANT_CITIES.map((value) => ({ label: value, value }));
const cuisines = [
  { label: "Biryani", value: "Biryani" },
  { label: "Chinese", value: "Chinese" },
  { label: "Desserts", value: "Desserts" },
  { label: "Healthy", value: "Healthy" },
  { label: "North Indian", value: "North Indian" },
  { label: "Seafood", value: "Seafood" },
  { label: "South Indian", value: "South Indian" },
  { label: "Street Food", value: "Street Food" },
];

const diets = [
  { label: "Vegetarian", value: "veg" },
  { label: "Eggetarian", value: "eggetarian" },
  { label: "Non-vegetarian", value: "nonveg" },
  { label: "Jain", value: "jain" },
];
const spiceCategories = SPICE_CATEGORY_VALUES.map((value) => {
  const levels = SPICE_CATEGORY_LEVELS[value];
  const range =
    levels.length > 1
      ? `${levels[0]}–${levels[levels.length - 1]}`
      : String(levels[0]);

  return {
    label: `${SPICE_CATEGORY_LABELS[value]} (${range})`,
    value,
  };
});

const allergens = [
  { label: "Dairy", value: "dairy" },
  { label: "Egg", value: "egg" },
  { label: "Gluten", value: "gluten" },
  { label: "Peanut", value: "peanut" },
  { label: "Shellfish", value: "shellfish" },
  { label: "Soy", value: "soy" },
  { label: "Tree nuts", value: "tree_nut" },
];

const budgets = [
  { label: "Dish up to ₹150", value: "under-150" },
  { label: "Dish up to ₹300", value: "150-300" },
  { label: "Dish up to ₹500", value: "300-500" },
  { label: "No dish-price cap", value: "500-plus" },
  { label: "Custom", value: "custom" },
] as const;
const moods = ["Comforting", "Fresh", "Spicy", "A little adventurous"];
const extras = ["High protein", "Generous portion", "Quick pickup", "Great value"];

type Choice<T extends string = string> = {
  label: string;
  value: T;
};

type ChoiceGroupProps<T extends string> = {
  id: string;
  title: string;
  hint: string;
  choices: readonly Choice<T>[];
  value: T | null;
  onSelect: (value: T | null) => void;
  children?: ReactNode;
};

function ChoiceGroup<T extends string>({
  id,
  title,
  hint,
  choices,
  value,
  onSelect,
  children,
}: ChoiceGroupProps<T>) {
  return (
    <fieldset className="preference-group">
      <legend id={id} className="group-title">
        {title}
      </legend>
      <p id={`${id}-hint`} className="group-hint">
        {hint}
      </p>
      <div
        className="choice-list"
        role="group"
        aria-labelledby={id}
        aria-describedby={`${id}-hint`}
      >
        {choices.map(({ label, value: choiceValue }) => {
          const selected = value === choiceValue;

          return (
            <button
              key={choiceValue}
              className={`choice${selected ? " choice-selected" : ""}`}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(selected ? null : choiceValue)}
            >
              <span className="choice-check" aria-hidden="true">
                ✓
              </span>
              {label}
            </button>
          );
        })}
      </div>
      {children}
    </fieldset>
  );
}

function BriefRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="brief-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function getChoiceLabel(
  choices: readonly Choice[],
  value: string | null,
  fallback: string,
): string {
  return choices.find((choice) => choice.value === value)?.label ?? fallback;
}

export default function Home() {
  return (
    <AccountFlow>
      {(account) => <HomeExperience account={account} />}
    </AccountFlow>
  );
}

function HomeExperience({ account }: { account: AccountContext }) {
  const [experienceMode, setExperienceMode] = useState<"explore" | "ask">(
    "explore",
  );
  const [city, setCity] = useState<RestaurantCity | null>(null);
  const [cuisine, setCuisine] = useState<string | null>(null);
  const [diet, setDiet] = useState<string | null>(null);
  const [spiceCategory, setSpiceCategory] = useState<SpiceCategory | null>(
    null,
  );
  const [budget, setBudget] = useState<SearchBudget | null>(null);
  const [customBudget, setCustomBudget] = useState("");
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [mood, setMood] = useState<string | null>(null);
  const [selectedExtras, setSelectedExtras] = useState<string[]>([]);
  const [instructions, setInstructions] = useState("");
  const [searchState, setSearchState] = useState<RestaurantSearchState>({
    status: "idle",
  });

  const pickedCount =
    [city, cuisine, diet, spiceCategory, budget, mood].filter(Boolean).length +
    selectedAllergens.length +
    selectedExtras.length +
    Number(Boolean(instructions.trim()));

  function clearPreferences() {
    setCity(null);
    setCuisine(null);
    setDiet(null);
    setSpiceCategory(null);
    setBudget(null);
    setCustomBudget("");
    setSelectedAllergens([]);
    setMood(null);
    setSelectedExtras([]);
    setInstructions("");
    setSearchState({ status: "idle" });
  }

  async function findFood() {
    setSearchState({ status: "loading" });
    try {
      const url = buildRestaurantSearchUrl({
        city,
        cuisine,
        diet,
        spiceCategory,
        allergens: selectedAllergens,
        budget,
        customBudget,
      });
      const response = await fetch(url);
      const payload: unknown = await response.json();

      if (!response.ok) {
        const message =
          typeof payload === "object" &&
          payload !== null &&
          "error" in payload &&
          typeof payload.error === "string"
            ? payload.error
            : `Restaurant search failed (${response.status}).`;
        throw new Error(message);
      }

      if (!isRestaurantSearchResponse(payload)) {
        throw new Error("The restaurant search returned an invalid response.");
      }

      const data: RestaurantSearchResponse = payload;
      setSearchState({
        status: data.restaurants.length > 0 ? "results" : "empty",
        data,
      });
    } catch (error) {
      setSearchState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Restaurant search could not be completed.",
      });
    }
  }

  function toggleAllergen(allergen: string) {
    setSelectedAllergens((current) =>
      current.includes(allergen)
        ? current.filter((item) => item !== allergen)
        : [...current, allergen],
    );
  }

  function toggleExtra(extra: string) {
    setSelectedExtras((current) =>
      current.includes(extra)
        ? current.filter((item) => item !== extra)
        : [...current, extra],
    );
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="site-header">
        <div className="header-inner">
          <Link className="brand" href="/" aria-label="Twiggy Genie home">
            <svg
              className="brand-mark"
              viewBox="0 0 36 36"
              aria-hidden="true"
            >
              <path d="M10 27c5-4 9-10 13-19" />
              <path d="M14 22c-6 1-9-1-9-5 5-1 8 1 9 5Z" />
              <path d="M19 14c0-5 3-8 8-8 0 5-3 8-8 8Z" />
              <path d="M10 27h16" />
            </svg>
            <span translate="no">Twiggy Genie</span>
          </Link>
          <div className="header-account-controls">
            <p className="header-note">Find the better bite.</p>
            <button
              className="header-account-button"
              type="button"
              onClick={account.openAccount}
            >
              {account.status === "signed-in" ? "Your profile" : "Sign in"}
            </button>
            {account.status === "signed-in" && (
              <button
                className="header-account-button"
                type="button"
                onClick={() => void account.signOut()}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="page-shell" tabIndex={-1}>
        <section className="intro" aria-labelledby="page-title">
          <div className="intro-copy">
            <h1 id="page-title">
              What are you craving
              {" "}
              <span>today?</span>
            </h1>
            <p>
              Use filters to compare dishes in the catalog, or switch to a
              conversation when you want Twiggy to help.
            </p>
          </div>
          <aside className="comparison-note" aria-label="What makes a good match">
            <p className="comparison-title">A good match balances</p>
            <ul>
              <li>Taste</li>
              <li>Food quality</li>
              <li>Budget preference</li>
            </ul>
          </aside>
        </section>

        <div
          className="experience-mode-switch"
          role="group"
          aria-label="Choose how to find food"
        >
          <button
            id="explore-mode-button"
            className="experience-mode-button"
            type="button"
            aria-pressed={experienceMode === "explore"}
            aria-controls="explore-panel"
            onClick={() => setExperienceMode("explore")}
          >
            <span className="experience-mode-mark" aria-hidden="true" />
            <span className="experience-mode-title">Explore the dataset</span>
            <span className="experience-mode-description">
              Filter the catalog and compare matching dishes.
            </span>
          </button>
          <button
            id="ask-mode-button"
            className="experience-mode-button"
            type="button"
            aria-pressed={experienceMode === "ask"}
            aria-controls="ask-panel"
            onClick={() => setExperienceMode("ask")}
          >
            <span className="experience-mode-mark" aria-hidden="true" />
            <span className="experience-mode-title">Ask Twiggy</span>
            <span className="experience-mode-description">
              Chat with Twiggy using your saved food profile.
            </span>
          </button>
        </div>

        <section
          id="explore-panel"
          className="experience-panel"
          aria-labelledby="explore-mode-button"
          hidden={experienceMode !== "explore"}
        >
          <div className="discovery-layout">
            <section
              id="preferences"
              className="preferences"
              aria-label="Food preferences"
            >
              <ChoiceGroup
                id="city"
                title="Choose a city"
                hint="Pick where you want to eat, or leave it open."
                choices={cities}
                value={city}
                onSelect={setCity}
              />

              <ChoiceGroup
                id="cuisine"
                title="Choose a cuisine"
                hint="Pick a menu category, or keep it open. Only matching dishes appear."
                choices={cuisines}
                value={cuisine}
                onSelect={setCuisine}
              />

              <ChoiceGroup
                id="diet"
                title="Diet"
                hint="Jain matches should be vegetarian and marked Jain-friendly."
                choices={diets}
                value={diet}
                onSelect={setDiet}
              />

              <ChoiceGroup
                id="spice-level"
                title="Spice level"
                hint="Mild includes levels 0–2. Medium, Spicy, and Very spicy match levels 3, 4, and 5."
                choices={spiceCategories}
                value={spiceCategory}
                onSelect={setSpiceCategory}
              />

              <fieldset className="preference-group">
                <legend id="allergens" className="group-title">
                  Allergen avoidance
                </legend>
                <p id="allergens-hint" className="group-hint">
                  Choose any ingredients to avoid. Tree nuts maps to the dataset
                  value tree_nut.
                </p>
                <div
                  className="choice-list"
                  role="group"
                  aria-labelledby="allergens"
                  aria-describedby="allergens-hint"
                >
                  {allergens.map(({ label, value }) => {
                    const selected = selectedAllergens.includes(value);

                    return (
                      <button
                        key={value}
                        className={`choice${selected ? " choice-selected" : ""}`}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleAllergen(value)}
                      >
                        <span className="choice-check" aria-hidden="true">
                          ✓
                        </span>
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <ChoiceGroup
                id="budget"
                title="Budget preference"
                hint="Caps apply to each dish, not the full order. The open option adds no dish-price cap."
                choices={budgets}
                value={budget}
                onSelect={(value) => {
                  setBudget(value);
                  if (value !== "custom") {
                    setCustomBudget("");
                  }
                }}
              >
                {budget === "custom" && (
                  <div className="custom-budget-group">
                    <label className="group-title" htmlFor="custom-budget">
                      Maximum dish price (₹)
                    </label>
                    <input
                      id="custom-budget"
                      className="custom-budget-input"
                      type="number"
                      min="0"
                      step="any"
                      inputMode="decimal"
                      value={customBudget}
                      onChange={(event) => setCustomBudget(event.target.value)}
                    />
                  </div>
                )}
              </ChoiceGroup>

              <ChoiceGroup
                id="mood"
                title="Mood preference"
                hint="A feeling, not a guaranteed dataset filter."
                choices={moods.map((value) => ({ label: value, value }))}
                value={mood}
                onSelect={setMood}
              />

              <fieldset className="preference-group extras-group">
                <legend id="extras" className="group-title">
                  Other preferences
                </legend>
                <p id="extras-hint" className="group-hint">
                  Choose any that matter; these are preferences, not guaranteed
                  menu filters.
                </p>
                <div
                  className="choice-list"
                  role="group"
                  aria-labelledby="extras"
                  aria-describedby="extras-hint"
                >
                  {extras.map((extra) => {
                    const selected = selectedExtras.includes(extra);

                    return (
                      <button
                        key={extra}
                        className={`choice${selected ? " choice-selected" : ""}`}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleExtra(extra)}
                      >
                        <span className="choice-check" aria-hidden="true">
                          ✓
                        </span>
                        {extra}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="instructions-group">
                <label className="group-title" htmlFor="instructions">
                  Anything else?
                </label>
                <p id="instructions-hint" className="group-hint">
                  Add a craving or request that the menu data may not capture.
                </p>
                <textarea
                  id="instructions"
                  className="instructions-input"
                  name="instructions"
                  autoComplete="off"
                  maxLength={240}
                  rows={3}
                  placeholder="Something crunchy, not too spicy…"
                  value={instructions}
                  aria-describedby="instructions-hint instructions-count"
                  onChange={(event) => setInstructions(event.target.value)}
                />
                <p id="instructions-count" className="character-count">
                  {instructions.length}/240
                </p>
              </div>

              <button
                className="find-food-button"
                type="button"
                disabled={searchState.status === "loading"}
                onClick={findFood}
              >
                {searchState.status === "loading" ? "Finding food…" : "Find now"}
              </button>
              <p className="search-note">
                Mood and written preferences stay in your brief; the search only
                uses filters supported by the menu.
              </p>
            </section>

            <aside className="brief-panel" aria-labelledby="brief-title">
              <div className="brief-heading">
                <div>
                  <p className="brief-kicker">Your plate brief</p>
                  <h2 id="brief-title">So far</h2>
                </div>
                {pickedCount > 0 && (
                  <button
                    className="clear-button"
                    type="button"
                    onClick={clearPreferences}
                  >
                    Clear picks
                  </button>
                )}
              </div>

              <p className="brief-status" role="status" aria-live="polite">
                {pickedCount === 0
                  ? "Nothing pinned down yet"
                  : `${pickedCount} ${pickedCount === 1 ? "detail" : "details"} noted`}
              </p>

              <dl className="brief-list">
                <BriefRow
                  label="City"
                  value={getChoiceLabel(cities, city, "Any")}
                />
                <BriefRow
                  label="Cuisine"
                  value={getChoiceLabel(cuisines, cuisine, "Open")}
                />
                <BriefRow
                  label="Diet"
                  value={getChoiceLabel(diets, diet, "Any")}
                />
                <BriefRow
                  label="Spice level"
                  value={getChoiceLabel(
                    spiceCategories,
                    spiceCategory,
                    "Open",
                  )}
                />
                <BriefRow
                  label="Avoid"
                  value={
                    selectedAllergens.length
                      ? selectedAllergens
                          .map((value) =>
                            getChoiceLabel(allergens, value, value),
                          )
                          .join(", ")
                      : "None"
                  }
                />
                <BriefRow
                  label="Budget"
                  value={
                    budget === "custom"
                      ? customBudget
                        ? `Up to ₹${customBudget} per dish`
                        : "Custom amount"
                      : getChoiceLabel(budgets, budget, "Flexible")
                  }
                />
                <BriefRow label="Mood preference" value={mood ?? "Open"} />
                <BriefRow
                  label="Other preferences"
                  value={selectedExtras.length ? selectedExtras.join(", ") : "None"}
                />
                <BriefRow
                  label="In your words"
                  value={instructions.trim() || "None yet"}
                />
              </dl>

              <p className="brief-footer">
                Every choice is optional. Budget filters dish prices; fees and
                order totals may differ.
              </p>
            </aside>
          </div>
          <RestaurantSearchResults state={searchState} onRetry={findFood} />
        </section>
        <section
          id="ask-panel"
          className="experience-panel"
          aria-labelledby="ask-mode-button"
          hidden={experienceMode !== "ask"}
        >
          {account.accessToken && account.profile ? (
            <ChatAgent
              accessToken={account.accessToken}
              deliveryAddress={account.profile.address}
            />
          ) : (
            <div className="chat-account-prompt">
              <div>
                <h2>Ask Twiggy with your saved food profile</h2>
                <p>
                  Sign in or create an account to keep your dietary choices and
                  cart attached to you.
                </p>
              </div>
              <button
                className="chat-primary-button"
                type="button"
                onClick={account.openAccount}
              >
                Sign in or create account
              </button>
            </div>
          )}
        </section>
      </main>

      <footer className="page-footer">
        Good food. Clear choices.
      </footer>
    </>
  );
}
