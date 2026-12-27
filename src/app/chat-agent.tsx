"use client";

import { useState, type FormEvent } from "react";
import {
  ALLERGENS,
  DIET_PREFERENCES,
  RESTAURANT_CITIES,
  type Allergen,
  type DietPreference,
  type RestaurantCity,
} from "@/types/catalog";
import type { EvaluationProfile } from "@/lib/evaluation-profile";

type CartItem = {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
};

type Cart = {
  restaurant_name: string;
  items: CartItem[];
  total: number;
} | null;

type Preview = {
  restaurant_id: string;
  items: CartItem[];
  total: number;
  expiresAt: string;
};

type TraceEntry = {
  id: string;
  name: string;
  summary: string;
  status: "working" | "done" | "error";
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  trace: TraceEntry[];
};

const dietLabels: Record<DietPreference, string> = {
  veg: "Vegetarian",
  eggetarian: "Eggetarian",
  jain: "Jain",
  nonveg: "Non-vegetarian",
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

function localId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function eventValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCartItem(value: unknown): value is CartItem {
  return (
    eventValue(value) &&
    typeof value.dish_id === "string" &&
    typeof value.name === "string" &&
    typeof value.quantity === "number" &&
    typeof value.unit_price === "number" &&
    typeof value.line_total === "number"
  );
}

function cartValue(value: unknown): Cart | undefined {
  if (value === null) {
    return null;
  }
  if (
    !eventValue(value) ||
    typeof value.restaurant_name !== "string" ||
    !Array.isArray(value.items) ||
    !value.items.every(isCartItem) ||
    typeof value.total !== "number"
  ) {
    return undefined;
  }
  return {
    restaurant_name: value.restaurant_name,
    items: value.items,
    total: value.total,
  };
}

function previewValue(value: unknown): Preview | undefined {
  if (!eventValue(value)) {
    return undefined;
  }
  const { restaurant_id, items, total, expiresAt } = value;
  if (
    typeof restaurant_id !== "string" ||
    !Array.isArray(items) ||
    !items.every(isCartItem) ||
    typeof total !== "number" ||
    typeof expiresAt !== "string"
  ) {
    return undefined;
  }
  return { restaurant_id, items, total, expiresAt };
}

function isDietPreference(value: string): value is DietPreference {
  return DIET_PREFERENCES.some((candidate) => candidate === value);
}

function isRestaurantCity(value: string): value is RestaurantCity {
  return RESTAURANT_CITIES.some((candidate) => candidate === value);
}

function isAllergen(value: string): value is Allergen {
  return ALLERGENS.some((candidate) => candidate === value);
}

export default function ChatAgent() {
  const [city, setCity] = useState<RestaurantCity | "">("");
  const [diet, setDiet] = useState<DietPreference | "">("");
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [cart, setCart] = useState<Cart>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pendingConfirmationId, setPendingConfirmationId] = useState("");
  const [busy, setBusy] = useState(false);

  function toggleAllergen(allergen: Allergen) {
    setAllergens((current) =>
      current.includes(allergen)
        ? current.filter((item) => item !== allergen)
        : [...current, allergen],
    );
  }

  async function startChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!city || !diet || profileBusy) {
      return;
    }

    setProfileBusy(true);
    setProfileError("");
    try {
      const profile: EvaluationProfile = {
        city,
        diet,
        allergens,
        budget: 500,
      };
      const response = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const result: unknown = await response.json();
      const payload = eventValue(result) ? result : null;
      if (!response.ok || typeof payload?.token !== "string") {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "The chat profile could not be created.",
        );
      }
      setAccessToken(payload.token);
      setMessages([
        {
          id: localId(),
          role: "assistant",
          content:
            "Hi, I’m Twiggy. Tell me what sounds good, and I’ll find options that fit your profile.",
          trace: [],
        },
      ]);
    } catch (error) {
      setProfileError(
        error instanceof Error
          ? error.message
          : "The chat profile could not be created.",
      );
    } finally {
      setProfileBusy(false);
    }
  }

  async function sendMessage(text: string) {
    const content = text.trim();
    if (!content || !accessToken || busy) {
      return;
    }

    const userMessage: ChatMessage = {
      id: localId(),
      role: "user",
      content,
      trace: [],
    };
    const assistantId = localId();
    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "", trace: [] },
    ]);
    setMessage("");
    setBusy(true);

    try {
      const history = messages
        .filter((item) => item.content)
        .slice(-12)
        .map(({ role, content: historyContent }) => ({
          role,
          content: historyContent,
        }));
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          message: content,
          history,
          pendingConfirmationId: pendingConfirmationId || undefined,
        }),
      });
      if (!response.ok || !response.body) {
        const result: unknown = await response.json().catch(() => null);
        const payload = eventValue(result) ? result : null;
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "The chat could not be completed. Try again.",
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      let doneReceived = false;

      function updateAssistant(update: (current: ChatMessage) => ChatMessage) {
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId ? update(item) : item,
          ),
        );
      }

      function handleEvent(value: Record<string, unknown>) {
        switch (value.type) {
          case "text":
            if (typeof value.text === "string") {
              updateAssistant((current) => ({
                ...current,
                content: current.content + value.text,
              }));
              if (
                value.text.includes("no longer valid") ||
                value.text.includes("There isn't a current")
              ) {
                setPendingConfirmationId("");
                setPreview(null);
              }
            }
            break;
          case "tool_start":
            if (
              typeof value.id === "string" &&
              typeof value.name === "string"
            ) {
              const id = value.id;
              const name = value.name;
              updateAssistant((current) => ({
                ...current,
                trace: [
                  ...current.trace,
                  {
                    id,
                    name,
                    summary: "Working…",
                    status: "working",
                  },
                ],
              }));
            }
            break;
          case "tool_done":
            if (
              typeof value.id === "string" &&
              typeof value.name === "string"
            ) {
              const id = value.id;
              updateAssistant((current) => ({
                ...current,
                trace: current.trace.map((entry) =>
                  entry.id === id
                    ? {
                        ...entry,
                        summary:
                          typeof value.summary === "string"
                            ? value.summary
                            : entry.name,
                        status: value.isError === true ? "error" : "done",
                      }
                    : entry,
                ),
              }));
            }
            break;
          case "preview": {
            const safePreview = previewValue(value.preview);
            if (typeof value.confirmationId === "string" && safePreview) {
              setPendingConfirmationId(value.confirmationId);
              setPreview(safePreview);
            }
            break;
          }
          case "cart":
            {
              const updatedCart = cartValue(value.cart);
              if (updatedCart !== undefined) {
                setCart(updatedCart);
              }
            }
            break;
          case "confirmation_stale":
          case "order_placed":
            setPendingConfirmationId("");
            setPreview(null);
            break;
          case "error":
            updateAssistant((current) => ({
              ...current,
              content: [
                current.content,
                typeof value.message === "string"
                  ? value.message
                  : "The chat could not be completed. Try again.",
              ]
                .filter(Boolean)
                .join("\n\n"),
            }));
            break;
          case "done":
            doneReceived = true;
            break;
        }
      }

      while (true) {
        const { value, done } = await reader.read();
        buffered += decoder.decode(value, { stream: !done });
        const chunks = buffered.split("\n\n");
        buffered = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const data = chunk
            .split(/\r?\n/)
            .find((line) => line.startsWith("data: "))
            ?.slice(6);
          if (!data) {
            continue;
          }
          try {
            const parsed: unknown = JSON.parse(data);
            if (eventValue(parsed)) {
              handleEvent(parsed);
            }
          } catch {
            throw new Error("The chat stream returned invalid data.");
          }
        }
        if (done) {
          break;
        }
      }
      if (!doneReceived) {
        throw new Error("The chat stream ended before the reply was complete.");
      }
    } catch (error) {
      setMessages((current) =>
        current.map((item) =>
          item.id === assistantId
            ? {
                ...item,
                  content: [
                    item.content,
                    error instanceof Error
                      ? error.message
                      : "The chat could not be completed. Try again.",
                  ]
                    .filter(Boolean)
                    .join("\n\n"),
              }
            : item,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(message);
  }

  return (
    <section className="chat-agent-section" aria-labelledby="chat-agent-title">
      <div className="chat-agent-heading">
        <div>
          <p className="chat-agent-kicker">A better bite, by conversation</p>
          <h2 id="chat-agent-title">Ask Twiggy</h2>
        </div>
        <p>
          Restaurant and dish details come from the catalog. Your saved diet
          and allergens are checked before anything reaches your cart.
        </p>
      </div>

      {!accessToken ? (
        <form className="chat-profile-form" onSubmit={startChat}>
          <div className="chat-profile-copy">
            <h3>Set your food profile</h3>
            <p>
              This demo creates an evaluation account with the choices below.
              Your diet and allergen restrictions are enforced by the server.
            </p>
          </div>
          <div className="chat-profile-fields">
            <label>
              Home city
              <select
                required
                value={city}
                onChange={(event) => {
                  const value = event.target.value;
                  setCity(value === "" || isRestaurantCity(value) ? value : "");
                }}
              >
                <option value="">Choose a city</option>
                {RESTAURANT_CITIES.map((option) => (
                  <option value={option} key={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Diet
              <select
                required
                value={diet}
                onChange={(event) => {
                  const value = event.target.value;
                  setDiet(value === "" || isDietPreference(value) ? value : "");
                }}
              >
                <option value="">Choose a diet</option>
                {DIET_PREFERENCES.map((option) => (
                  <option value={option} key={option}>
                    {dietLabels[option]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="chat-allergen-fieldset">
            <legend>Avoid these allergens</legend>
            <div className="chat-allergen-list">
              {ALLERGENS.map((allergen) => (
                <label className="chat-allergen-choice" key={allergen}>
                  <input
                    type="checkbox"
                    checked={allergens.includes(allergen)}
                    onChange={(event) => {
                      if (isAllergen(event.target.value)) {
                        toggleAllergen(event.target.value);
                      }
                    }}
                    value={allergen}
                  />
                  {allergenLabels[allergen]}
                </label>
              ))}
            </div>
          </fieldset>
          {profileError && (
            <p className="chat-error" role="alert">
              {profileError}
            </p>
          )}
          <button className="chat-primary-button" disabled={profileBusy}>
            {profileBusy ? "Preparing your profile…" : "Start a chat"}
          </button>
        </form>
      ) : (
        <div className="chat-workspace">
          <section className="chat-conversation" aria-label="Chat with Twiggy">
            <div className="chat-messages" aria-live="polite">
              {messages.map((item) => (
                <article
                  className={`chat-message chat-message-${item.role}`}
                  key={item.id}
                >
                  <p className="chat-message-speaker">
                    {item.role === "user" ? "You" : "Twiggy"}
                  </p>
                  {item.content ? (
                    <p className="chat-message-content">{item.content}</p>
                  ) : (
                    <p className="chat-message-content chat-thinking">
                      Twiggy is checking the menu…
                    </p>
                  )}
                  {item.trace.length > 0 && (
                    <details className="chat-trace" open>
                      <summary>
                        Activity · {item.trace.length}{" "}
                        {item.trace.length === 1 ? "check" : "checks"}
                      </summary>
                      <ul>
                        {item.trace.map((entry) => (
                          <li
                            className={`chat-trace-${entry.status}`}
                            key={entry.id}
                          >
                            <span className="chat-trace-name">
                              {entry.name.replaceAll("_", " ")}
                            </span>
                            <span>{entry.summary}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </article>
              ))}
            </div>
            {preview && pendingConfirmationId && (
              <div className="chat-preview" aria-labelledby="chat-preview-title">
                <div className="chat-preview-heading">
                  <h3 id="chat-preview-title">Order preview</h3>
                  <span>Not placed yet</span>
                </div>
                <ul>
                  {preview.items.map((item) => (
                    <li key={item.dish_id}>
                      <span>
                        {item.quantity} × {item.name}
                      </span>
                      <strong>₹{item.line_total}</strong>
                    </li>
                  ))}
                </ul>
                <p className="chat-preview-total">
                  <span>Menu total</span>
                  <strong>₹{preview.total}</strong>
                </p>
                <p className="chat-preview-expiry">
                  Valid until {new Date(preview.expiresAt).toLocaleTimeString()}
                  . Fees may apply.
                </p>
                <button
                  className="chat-confirm-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void sendMessage("yes")}
                >
                  Yes, place this order
                </button>
              </div>
            )}
            <form className="chat-composer" onSubmit={submitMessage}>
              <label className="visually-hidden" htmlFor="chat-message">
                Message Twiggy
              </label>
              <textarea
                id="chat-message"
                rows={2}
                maxLength={1_000}
                placeholder="Try “Find me a mild vegetarian lunch under ₹300”…"
                value={message}
                disabled={busy}
                onChange={(event) => setMessage(event.target.value)}
              />
              <button
                className="chat-primary-button"
                disabled={busy || !message.trim()}
              >
                {busy ? "Thinking…" : "Send"}
              </button>
            </form>
            <p className="chat-profile-note">
              Diet and allergens stay attached to this chat profile. A clear
              “yes” is required to place a previewed order.
            </p>
          </section>

          <aside className="chat-cart-panel" aria-labelledby="chat-cart-title">
            <div className="chat-cart-heading">
              <div className="chat-cart-mark" aria-hidden="true">
                <svg viewBox="0 0 40 40">
                  <path d="M9 11h4l3 17h15l4-12H15" />
                  <circle cx="18" cy="33" r="1.7" />
                  <circle cx="29" cy="33" r="1.7" />
                </svg>
              </div>
              <div>
                <p>Your basket</p>
                <h3 id="chat-cart-title">
                  {cart?.restaurant_name ?? "Ready when you are"}
                </h3>
              </div>
            </div>
            {!cart || cart.items.length === 0 ? (
              <p className="chat-cart-empty">
                Ask for a dish or restaurant and I’ll keep your cart up to date.
              </p>
            ) : (
              <>
                <ul className="chat-cart-items">
                  {cart.items.map((item) => (
                    <li key={item.dish_id}>
                      <span>
                        <strong>{item.quantity} ×</strong> {item.name}
                      </span>
                      <span>₹{item.line_total}</span>
                    </li>
                  ))}
                </ul>
                <div className="chat-cart-total">
                  <span>Menu total</span>
                  <strong>₹{cart.total}</strong>
                </div>
                <p className="chat-cart-footnote">
                  Fees are not included. Review the order preview before
                  confirming.
                </p>
              </>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
