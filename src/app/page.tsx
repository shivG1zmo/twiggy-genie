"use client";

import { useState } from "react";
import Link from "next/link";

const categories = [
  "Noodles",
  "Rice & grains",
  "Wraps",
  "Comfort food",
  "Salads & greens",
  "Something else",
];

const diets = [
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Halal",
  "Gluten-free",
  "Dairy-free",
];

const budgets = ["Under 12", "12–20", "20+"];
const moods = ["Comforting", "Fresh", "Spicy", "A little adventurous"];
const extras = ["High protein", "Generous portion", "Quick pickup", "Great value"];

type ChoiceGroupProps = {
  id: string;
  title: string;
  hint: string;
  choices: readonly string[];
  value: string | null;
  onSelect: (value: string | null) => void;
};

function ChoiceGroup({
  id,
  title,
  hint,
  choices,
  value,
  onSelect,
}: ChoiceGroupProps) {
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
        {choices.map((choice) => {
          const selected = value === choice;

          return (
            <button
              key={choice}
              className={`choice${selected ? " choice-selected" : ""}`}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(selected ? null : choice)}
            >
              <span className="choice-check" aria-hidden="true">
                ✓
              </span>
              {choice}
            </button>
          );
        })}
      </div>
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

export default function Home() {
  const [category, setCategory] = useState<string | null>(null);
  const [diet, setDiet] = useState<string | null>(null);
  const [budget, setBudget] = useState<string | null>(null);
  const [mood, setMood] = useState<string | null>(null);
  const [selectedExtras, setSelectedExtras] = useState<string[]>([]);
  const [instructions, setInstructions] = useState("");

  const pickedCount =
    [category, diet, budget, mood].filter(Boolean).length +
    selectedExtras.length +
    Number(Boolean(instructions.trim()));

  function clearPreferences() {
    setCategory(null);
    setDiet(null);
    setBudget(null);
    setMood(null);
    setSelectedExtras([]);
    setInstructions("");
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
          <p className="header-note">Find the better bite.</p>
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
              Start with what sounds good. Leave anything open—weigh taste,
              quality, portions, and what you really pay.
            </p>
          </div>
          <aside className="comparison-note" aria-label="What makes a good match">
            <p className="comparison-title">A good match balances</p>
            <ul>
              <li>Taste</li>
              <li>Food quality</li>
              <li>Real total</li>
            </ul>
          </aside>
        </section>

        <div className="discovery-layout">
          <section
            id="preferences"
            className="preferences"
            aria-label="Food preferences"
          >
            <ChoiceGroup
              id="category"
              title="What sounds good?"
              hint="Pick a kind of food, or keep it open."
              choices={categories}
              value={category}
              onSelect={setCategory}
            />

            <ChoiceGroup
              id="diet"
              title="Anything to eat around?"
              hint="Only choose what matters to you."
              choices={diets}
              value={diet}
              onSelect={setDiet}
            />

            <ChoiceGroup
              id="budget"
              title="What feels right to spend?"
              hint="Per person, in your local currency."
              choices={budgets}
              value={budget}
              onSelect={setBudget}
            />

            <ChoiceGroup
              id="mood"
              title="What kind of mood?"
              hint="Go with a feeling, not a food rule."
              choices={moods}
              value={mood}
              onSelect={setMood}
            />

            <fieldset className="preference-group extras-group">
              <legend id="extras" className="group-title">
                Little things that matter
              </legend>
              <p id="extras-hint" className="group-hint">
                Choose any that would make your meal better.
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
                Add a craving, a must-have, or a hard no.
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
              <BriefRow label="Food" value={category ?? "Open"} />
              <BriefRow label="Diet" value={diet ?? "Any"} />
              <BriefRow label="Budget" value={budget ?? "Flexible"} />
              <BriefRow label="Mood" value={mood ?? "Open"} />
              <BriefRow
                label="Extra"
                value={selectedExtras.length ? selectedExtras.join(", ") : "None"}
              />
              <BriefRow
                label="In your words"
                value={instructions.trim() || "None yet"}
              />
            </dl>

            <p className="brief-footer">
              Every choice is optional. Change your mind whenever you like.
            </p>
          </aside>
        </div>
      </main>

      <footer className="page-footer">
        Good food. Clear choices.
      </footer>
    </>
  );
}
