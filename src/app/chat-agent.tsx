"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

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

type CheckoutPreview = Preview & {
  confirmationId: string;
  restaurant_name: string;
  eta_minutes: number;
  eta_note: string;
};

const orderStages = [
  "placed",
  "accepted",
  "preparing",
  "out_for_delivery",
  "delivered",
] as const;

type OrderStatus = (typeof orderStages)[number] | "cancelled";

type Order = {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  items: CartItem[];
  total: number;
  created_at: string;
  updated_at: string;
};

type DishOption = {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  dish_name: string;
  price: number;
  dish_rating: number;
  restaurant_rating: number;
  spice_level: number;
  spice_label: string;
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
  options?: DishOption[];
  optionRequest?: string;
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

function checkoutPreviewValue(value: unknown): CheckoutPreview | undefined {
  if (
    !eventValue(value) ||
    typeof value.confirmationId !== "string" ||
    typeof value.restaurant_id !== "string" ||
    typeof value.restaurant_name !== "string" ||
    !Array.isArray(value.items) ||
    !value.items.every(isCartItem) ||
    typeof value.total !== "number" ||
    typeof value.expiresAt !== "string" ||
    typeof value.eta_minutes !== "number" ||
    typeof value.eta_note !== "string"
  ) {
    return undefined;
  }
  return {
    confirmationId: value.confirmationId,
    restaurant_id: value.restaurant_id,
    restaurant_name: value.restaurant_name,
    items: value.items,
    total: value.total,
    expiresAt: value.expiresAt,
    eta_minutes: value.eta_minutes,
    eta_note: value.eta_note,
  };
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    typeof value === "string" &&
    [...orderStages, "cancelled"].some((status) => status === value)
  );
}

function orderValue(value: unknown): Order | undefined {
  if (!eventValue(value)) {
    return undefined;
  }
  const status = isOrderStatus(value.status) ? value.status : undefined;
  if (
    typeof value.id !== "string" ||
    typeof value.restaurant_id !== "string" ||
    typeof value.restaurant_name !== "string" ||
    !status ||
    !Array.isArray(value.items) ||
    !value.items.every(isCartItem) ||
    typeof value.total !== "number" ||
    typeof value.created_at !== "string" ||
    typeof value.updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id: value.id,
    restaurant_id: value.restaurant_id,
    restaurant_name: value.restaurant_name,
    status,
    items: value.items,
    total: value.total,
    created_at: value.created_at,
    updated_at: value.updated_at,
  };
}

function ordersValue(value: unknown): Order[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const orders = value.map(orderValue);
  return orders.some((order) => order === undefined)
    ? undefined
    : orders.filter((order): order is Order => order !== undefined);
}

function dishOptionValue(value: unknown): DishOption | undefined {
  if (
    !eventValue(value) ||
    typeof value.dish_id !== "string" ||
    typeof value.restaurant_id !== "string" ||
    typeof value.restaurant_name !== "string" ||
    typeof value.dish_name !== "string" ||
    typeof value.price !== "number" ||
    typeof value.dish_rating !== "number" ||
    typeof value.restaurant_rating !== "number" ||
    typeof value.spice_level !== "number" ||
    typeof value.spice_label !== "string"
  ) {
    return undefined;
  }
  return {
    dish_id: value.dish_id,
    restaurant_id: value.restaurant_id,
    restaurant_name: value.restaurant_name,
    dish_name: value.dish_name,
    price: value.price,
    dish_rating: value.dish_rating,
    restaurant_rating: value.restaurant_rating,
    spice_level: value.spice_level,
    spice_label: value.spice_label,
  };
}

export default function ChatAgent({
  accessToken,
  deliveryAddress,
}: {
  accessToken: string;
  deliveryAddress: string;
}) {
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: localId(),
      role: "assistant",
      content: "What are you craving today?",
      trace: [],
    },
  ]);
  const [suggestions, setSuggestions] = useState<DishOption[]>([]);
  const [suggestionMessage, setSuggestionMessage] = useState("");
  const [suggestionsLoading, setSuggestionsLoading] = useState(true);
  const [suggestionError, setSuggestionError] = useState("");
  const [hasStarted, setHasStarted] = useState(false);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [cart, setCart] = useState<Cart>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pendingConfirmationId, setPendingConfirmationId] = useState("");
  const [checkoutPreview, setCheckoutPreview] =
    useState<CheckoutPreview | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [showOrders, setShowOrders] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersBusy, setOrdersBusy] = useState(false);
  const [ordersError, setOrdersError] = useState("");
  const [placedOrder, setPlacedOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadSuggestions() {
      setSuggestionsLoading(true);
      setSuggestionError("");
      try {
        const response = await fetch("/api/chat/ordering", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ action: "suggestions" }),
        });
        const result: unknown = await response.json().catch(() => null);
        const payload = eventValue(result) ? result : null;
        if (!response.ok) {
          throw new Error(
            typeof payload?.error === "string"
              ? payload.error
              : "Suggestions could not be loaded.",
          );
        }
        const parsedSuggestions = Array.isArray(payload?.suggestions)
          ? payload.suggestions.map(dishOptionValue)
          : undefined;
        if (
          typeof payload?.message !== "string" ||
          !parsedSuggestions ||
          parsedSuggestions.some((option) => option === undefined)
        ) {
          throw new Error("The chat returned invalid suggestions.");
        }
        const initialCart = cartValue(payload.cart);
        if (initialCart === undefined) {
          throw new Error("The cart could not be loaded.");
        }
        if (active) {
          setSuggestions(
            parsedSuggestions.filter(
              (option): option is DishOption => option !== undefined,
            ),
          );
          setSuggestionMessage(payload.message);
          setCart(initialCart);
        }
      } catch (error) {
        if (active) {
          setSuggestionError(
            error instanceof Error
              ? error.message
              : "Suggestions could not be loaded.",
          );
        }
      } finally {
        if (active) {
          setSuggestionsLoading(false);
        }
      }
    }

    if (accessToken) {
      void loadSuggestions();
    }
    return () => {
      active = false;
    };
  }, [accessToken]);

  async function postOrderingRequest(
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const response = await fetch("/api/chat/ordering", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    });
    const result: unknown = await response.json().catch(() => null);
    const payload = eventValue(result) ? result : null;
    if (!response.ok) {
      throw new Error(
        typeof payload?.error === "string"
          ? payload.error
          : "The chat order could not be completed.",
      );
    }
    if (!payload) {
      throw new Error("The chat order returned an invalid response.");
    }
    return payload;
  }

  async function beginCheckout() {
    if (!cart?.items.length || busy || cartBusy || checkoutBusy) {
      return;
    }
    setCheckoutError("");
    setCheckoutBusy(true);
    try {
      const payload = await postOrderingRequest({
        action: "checkout_preview",
      });
      const safePreview = checkoutPreviewValue(payload.preview);
      if (payload.kind !== "checkout_preview" || !safePreview) {
        throw new Error("The checkout preview returned invalid details.");
      }
      setCheckoutPreview(safePreview);
      setPendingConfirmationId("");
      setPreview(null);
    } catch (error) {
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "The checkout preview could not be loaded.",
      );
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function refreshOrders() {
    if (!accessToken || ordersBusy) {
      return;
    }
    setOrdersBusy(true);
    setOrdersError("");
    try {
      const payload = await postOrderingRequest({ action: "order_history" });
      const currentOrders = ordersValue(payload.orders);
      if (payload.kind !== "order_history" || !currentOrders) {
        throw new Error("Order history returned invalid details.");
      }
      setOrders(currentOrders);
      setPlacedOrder((current) =>
        current
          ? currentOrders.find((order) => order.id === current.id) ?? current
          : null,
      );
    } catch (error) {
      setOrdersError(
        error instanceof Error
          ? error.message
          : "Your orders could not be refreshed.",
      );
    } finally {
      setOrdersBusy(false);
    }
  }

  async function placeCheckoutOrder() {
    if (!checkoutPreview || busy || cartBusy || checkoutBusy) {
      return;
    }
    setCheckoutBusy(true);
    setCheckoutError("");
    try {
      const payload = await postOrderingRequest({
        action: "place_order",
        confirmationId: checkoutPreview.confirmationId,
      });
      const order = orderValue(payload.order);
      if (payload.kind !== "order_placed" || !order) {
        throw new Error("The placed order returned invalid details.");
      }
      setPlacedOrder(order);
      setOrders((current) => [
        order,
        ...current.filter((candidate) => candidate.id !== order.id),
      ]);
      setCheckoutPreview(null);
      setCart(null);
      setShowOrders(true);
      void refreshOrders();
    } catch (error) {
      setCheckoutError(
        error instanceof Error
          ? error.message
          : "The order could not be placed.",
      );
    } finally {
      setCheckoutBusy(false);
    }
  }

  function openOrderHistory() {
    setShowOrders(true);
    void refreshOrders();
  }

  function appendOrderingResult(
    userText: string,
    content: string,
    options?: DishOption[],
    optionRequest?: string,
  ) {
    setMessages((current) => [
      ...current,
      { id: localId(), role: "user", content: userText, trace: [] },
      {
        id: localId(),
        role: "assistant",
        content,
        trace: [],
        ...(options ? { options } : {}),
        ...(optionRequest ? { optionRequest } : {}),
      },
    ]);
  }

  async function sendOrderingMessage(text: string) {
    const content = text.trim();
    if (!content || !accessToken || busy || cartBusy || checkoutBusy) {
      return;
    }

    setHasStarted(true);
    setMessage("");
    setBusy(true);
    let shouldUseGeneralChat = false;
    try {
      const payload = await postOrderingRequest({
        action: "message",
        message: content,
      });
      if (payload.handled !== true) {
        shouldUseGeneralChat = true;
      } else if (payload.kind === "options") {
        const rawOptions = Array.isArray(payload.options)
          ? payload.options.map(dishOptionValue)
          : undefined;
        if (
          typeof payload.message !== "string" ||
          !rawOptions ||
          rawOptions.some((option) => option === undefined)
        ) {
          throw new Error("The chat returned invalid dish options.");
        }
        appendOrderingResult(
          content,
          payload.message,
          rawOptions.filter(
            (option): option is DishOption => option !== undefined,
          ),
          content,
        );
      } else if (payload.kind === "added") {
        const option = dishOptionValue(payload.option);
        const updatedCart = cartValue(payload.cart);
        if (
          typeof payload.message !== "string" ||
          !option ||
          updatedCart === undefined ||
          updatedCart === null
        ) {
          throw new Error("The cart update returned an invalid response.");
        }
        appendOrderingResult(content, payload.message);
        setCart(updatedCart);
        setPendingConfirmationId("");
        setPreview(null);
        setCheckoutPreview(null);
      } else {
        throw new Error("The chat returned an unknown ordering response.");
      }
    } catch (error) {
      appendOrderingResult(
        content,
        error instanceof Error
          ? error.message
          : "The chat order could not be completed.",
      );
    } finally {
      setBusy(false);
    }
    if (shouldUseGeneralChat) {
      void sendMessage(content);
    }
  }

  async function selectDish(option: DishOption, request: string) {
    if (!accessToken || busy || cartBusy || checkoutBusy) {
      return;
    }
    setHasStarted(true);
    setBusy(true);
    try {
      const payload = await postOrderingRequest({
        action: "select",
        dish_id: option.dish_id,
        message: request,
      });
      const updatedCart = cartValue(payload.cart);
      if (
        payload.kind !== "added" ||
        typeof payload.message !== "string" ||
        updatedCart === undefined ||
        updatedCart === null
      ) {
        throw new Error("The cart update returned an invalid response.");
      }
      appendOrderingResult(
        `Add ${option.dish_name} from ${option.restaurant_name} to my cart`,
        payload.message,
      );
      setCart(updatedCart);
      setPendingConfirmationId("");
      setPreview(null);
      setCheckoutPreview(null);
    } catch (error) {
      appendOrderingResult(
        `Add ${option.dish_name} from ${option.restaurant_name} to my cart`,
        error instanceof Error
          ? error.message
          : "The dish could not be added to your cart.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage(text: string) {
    const content = text.trim();
    if (!content || !accessToken || busy || cartBusy || checkoutBusy) {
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
          content: historyContent.slice(-1_000),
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
                setCheckoutPreview(null);
              }
            }
            break;
          case "confirmation_stale":
            setPendingConfirmationId("");
            setPreview(null);
            break;
          case "order_placed":
            setPendingConfirmationId("");
            setPreview(null);
            setShowOrders(true);
            void refreshOrders();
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

  async function removeCartItem(dishId: string) {
    const previousCart = cart;
    if (!previousCart || !accessToken || busy || cartBusy || checkoutBusy) {
      return;
    }

    const remainingItems = previousCart.items.filter(
      (item) => item.dish_id !== dishId,
    );
    if (remainingItems.length === previousCart.items.length) {
      return;
    }

    setCartError("");
    setCart({
      ...previousCart,
      items: remainingItems,
      total: remainingItems.reduce((sum, item) => sum + item.line_total, 0),
    });
    setCheckoutPreview(null);
    setCartBusy(true);

    try {
      const response = await fetch("/api/cart", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ dish_id: dishId }),
      });
      const result: unknown = await response.json().catch(() => null);
      const payload = eventValue(result) ? result : null;
      if (!response.ok) {
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "The cart item could not be removed.",
        );
      }
      const updatedCart = cartValue(payload?.cart);
      if (updatedCart === undefined) {
        throw new Error("The cart update returned an invalid response.");
      }
      setCart(updatedCart);
      setPendingConfirmationId("");
      setPreview(null);
    } catch (error) {
      setCart(previousCart);
      setCartError(
        error instanceof Error
          ? error.message
          : "The cart item could not be removed.",
      );
    } finally {
      setCartBusy(false);
    }
  }

  function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendOrderingMessage(message);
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
                  {item.options && item.options.length > 0 && (
                    <div className="chat-dish-results">
                      <div
                        className="chat-order-choices"
                        aria-label="Add one of the top three dishes"
                      >
                        <p className="chat-result-label">
                          Choose a dish to add
                        </p>
                        {item.options.slice(0, 3).map((option) => (
                          <button
                            className="chat-dish-choice"
                            type="button"
                            key={option.dish_id}
                            disabled={busy || cartBusy}
                            onClick={() =>
                              void selectDish(option, item.optionRequest ?? "")
                            }
                          >
                            <span>
                              <strong>{option.dish_name}</strong>
                              <span>
                                {option.restaurant_name} · ₹{option.price}
                              </span>
                            </span>
                            <span className="chat-dish-choice-detail">
                              {option.dish_rating.toFixed(1)}/5 ·{" "}
                              {option.spice_label}
                            </span>
                          </button>
                        ))}
                      </div>
                      <div className="chat-full-matches">
                        <h4>All matching dishes</h4>
                        <ul>
                          {item.options.map((option) => (
                            <li key={option.dish_id}>
                              <span className="chat-match-main">
                                <strong>{option.dish_name}</strong>
                                <span>{option.restaurant_name}</span>
                              </span>
                              <span className="chat-match-price">
                                ₹{option.price}
                              </span>
                              <span className="chat-match-detail">
                                Dish {option.dish_rating.toFixed(1)}/5 ·
                                Restaurant{" "}
                                {option.restaurant_rating.toFixed(1)}/5 ·{" "}
                                {option.spice_label}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
            {!hasStarted && (
              <div className="chat-craving-suggestions">
                <p className="chat-suggestion-intro">
                  {suggestionsLoading
                    ? "Finding ideas that fit your profile…"
                    : suggestionMessage}
                </p>
                {suggestions.length > 0 && (
                  <div className="chat-suggestion-list">
                    {suggestions.map((option) => (
                      <button
                        className="chat-suggestion-button"
                        type="button"
                        key={option.dish_id}
                        disabled={busy || cartBusy}
                        onClick={() =>
                          void sendOrderingMessage(
                            `Find me ${option.dish_name}`,
                          )
                        }
                      >
                        <strong>{option.dish_name}</strong>
                        <span>
                          {option.restaurant_name} · ₹{option.price}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {suggestionError && (
                  <p className="chat-suggestion-error" role="alert">
                    {suggestionError}
                  </p>
                )}
                <button
                  className="chat-other-button"
                  type="button"
                  onClick={() => messageInput.current?.focus()}
                >
                  Other — type your own request
                </button>
              </div>
            )}
            {busy && (
              <p className="chat-request-status" role="status">
                Twiggy is checking the menu…
              </p>
            )}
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
                  disabled={busy || cartBusy}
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
                ref={messageInput}
                rows={2}
                maxLength={1_000}
                placeholder="Try “Find me a mild vegetarian lunch under ₹300”…"
                value={message}
                disabled={busy || cartBusy || checkoutBusy}
                onChange={(event) => setMessage(event.target.value)}
              />
              <button
                className="chat-primary-button"
                disabled={busy || cartBusy || checkoutBusy || !message.trim()}
              >
                {busy ? "Thinking…" : "Send"}
              </button>
            </form>
            <p className="chat-profile-note">
              Diet and allergens stay attached to this chat profile. Orders
              are placed only after you choose Place order in a preview.
            </p>
          </section>

          <aside
            className="chat-cart-panel"
            aria-labelledby="chat-cart-title"
            aria-busy={cartBusy || checkoutBusy || ordersBusy}
          >
            <div className="chat-cart-heading">
              <div className="chat-cart-mark" aria-hidden="true">
                <svg viewBox="0 0 40 40">
                  <path d="M9 11h4l3 17h15l4-12H15" />
                  <circle cx="18" cy="33" r="1.7" />
                  <circle cx="29" cy="33" r="1.7" />
                </svg>
              </div>
              <div>
                <p>{showOrders ? "Order history" : "Your basket"}</p>
                <h3 id="chat-cart-title">
                  {showOrders
                    ? "My orders"
                    : cart?.restaurant_name ?? "Ready when you are"}
                </h3>
              </div>
              <button
                className="chat-cart-view-toggle"
                type="button"
                aria-controls="chat-cart-content"
                onClick={() => {
                  if (showOrders) {
                    setShowOrders(false);
                  } else {
                    openOrderHistory();
                  }
                }}
              >
                {showOrders ? "Back to basket" : "My orders"}
              </button>
            </div>
            {cartError && !showOrders && (
              <p className="chat-cart-error" role="alert">
                {cartError}
              </p>
            )}
            <div id="chat-cart-content">
              {showOrders ? (
                <section
                  className="chat-order-history"
                  aria-labelledby="chat-order-history-title"
                >
                  <div className="chat-order-history-heading">
                    <h4 id="chat-order-history-title">Current and past orders</h4>
                    <button
                      className="chat-order-refresh"
                      type="button"
                      disabled={ordersBusy}
                      onClick={() => void refreshOrders()}
                    >
                      {ordersBusy ? "Refreshing…" : "Refresh status"}
                    </button>
                  </div>
                  {placedOrder && (
                    <p className="chat-order-placed" role="status">
                      Order #{placedOrder.id} placed. Current status:{" "}
                      {placedOrder.status.toUpperCase()}.
                    </p>
                  )}
                  {ordersError && (
                    <p className="chat-cart-error" role="alert">
                      {ordersError}
                    </p>
                  )}
                  {ordersBusy && (
                    <p className="chat-order-loading" role="status">
                      Refreshing your orders…
                    </p>
                  )}
                  {!ordersBusy && orders.length === 0 ? (
                    <p className="chat-cart-empty">
                      No orders yet. Orders you place will appear here.
                    </p>
                  ) : (
                    <ol className="chat-order-list">
                      {orders.map((order) => {
                        const activeStage = orderStages.findIndex(
                          (stage) => stage === order.status,
                        );
                        return (
                          <li className="chat-order-card" key={order.id}>
                            <div className="chat-order-card-heading">
                              <div>
                                <h4>Order #{order.id}</h4>
                                <p>
                                  {order.restaurant_name} ·{" "}
                                  {new Date(order.created_at).toLocaleString()}
                                </p>
                              </div>
                              <strong>₹{order.total}</strong>
                            </div>
                            <p className="chat-order-current">
                              Current status: {order.status.toUpperCase()}
                            </p>
                            {order.status === "cancelled" ? (
                              <p className="chat-order-cancelled">
                                This order was cancelled.
                              </p>
                            ) : (
                              <ol
                                className="chat-order-progress"
                                aria-label={`Order ${order.id} progress`}
                              >
                                {orderStages.map((stage, index) => (
                                  <li
                                    className={
                                      index < activeStage
                                        ? "is-complete"
                                        : index === activeStage
                                          ? "is-current"
                                          : ""
                                    }
                                    aria-current={
                                      index === activeStage ? "step" : undefined
                                    }
                                    key={stage}
                                  >
                                    {stage.toUpperCase()}
                                  </li>
                                ))}
                              </ol>
                            )}
                            <ul className="chat-order-items">
                              {order.items.map((item) => (
                                <li key={item.dish_id}>
                                  <span>
                                    {item.quantity} × {item.name}
                                  </span>
                                  <strong>₹{item.line_total}</strong>
                                </li>
                              ))}
                            </ul>
                          </li>
                        );
                      })}
                    </ol>
                  )}
                </section>
              ) : !cart || cart.items.length === 0 ? (
                <>
                  <p className="chat-cart-empty">
                    Ask for a dish or restaurant and I’ll keep your cart up to
                    date.
                  </p>
                  {cart && (
                  <div className="chat-cart-total" aria-live="polite">
                    <span>Menu total</span>
                    <strong>₹{cart.total}</strong>
                  </div>
                  )}
                </>
              ) : (
                <>
                  <ul className="chat-cart-items">
                    {cart.items.map((item) => (
                      <li key={item.dish_id}>
                        <span>
                          <strong>{item.quantity} ×</strong> {item.name}
                        </span>
                        <span>₹{item.line_total}</span>
                        <button
                          className="chat-cart-remove"
                          type="button"
                          aria-label={`Remove ${item.name} from cart`}
                          disabled={busy || cartBusy || checkoutBusy}
                          onClick={() => void removeCartItem(item.dish_id)}
                        >
                          {cartBusy ? "Removing…" : "Remove"}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="chat-cart-total" aria-live="polite">
                    <span>Menu total</span>
                    <strong>₹{cart.total}</strong>
                  </div>
                  <p className="chat-cart-footnote">
                    Fees are not included in the menu total.
                  </p>
                  {checkoutError && !checkoutPreview && (
                    <p className="chat-cart-error" role="alert">
                      {checkoutError}
                    </p>
                  )}
                  <button
                    className="chat-cart-checkout"
                    type="button"
                    disabled={busy || cartBusy || checkoutBusy}
                    onClick={() => void beginCheckout()}
                  >
                    {checkoutBusy ? "Preparing checkout…" : "Checkout"}
                  </button>
                  {checkoutPreview && (
                    <section
                      className="chat-checkout-preview"
                      aria-labelledby="chat-checkout-title"
                    >
                      <div className="chat-preview-heading">
                        <h3 id="chat-checkout-title">Order preview</h3>
                        <span>Not placed yet</span>
                      </div>
                      <p className="chat-checkout-restaurant">
                        {checkoutPreview.restaurant_name}
                      </p>
                      <ul>
                        {checkoutPreview.items.map((item) => (
                          <li key={item.dish_id}>
                            <span>
                              {item.quantity} × {item.name}
                            </span>
                            <strong>₹{item.line_total}</strong>
                          </li>
                        ))}
                      </ul>
                      <dl className="chat-checkout-details">
                        <div>
                          <dt>Deliver to</dt>
                          <dd>{deliveryAddress}</dd>
                        </div>
                        <div>
                          <dt>Estimated delivery</dt>
                          <dd>{checkoutPreview.eta_minutes} min</dd>
                        </div>
                      </dl>
                      <p className="chat-checkout-eta-note">
                        {checkoutPreview.eta_note}
                      </p>
                      <p className="chat-preview-total">
                        <span>Menu total</span>
                        <strong>₹{checkoutPreview.total}</strong>
                      </p>
                      <p className="chat-checkout-fees">
                        Delivery and service fees are not included in this
                        total.
                      </p>
                      {checkoutError && (
                        <p className="chat-cart-error" role="alert">
                          {checkoutError}
                        </p>
                      )}
                      <p className="chat-preview-expiry">
                        Preview valid until{" "}
                        {new Date(
                          checkoutPreview.expiresAt,
                        ).toLocaleTimeString()}
                        .
                      </p>
                      <button
                        className="chat-confirm-button"
                        type="button"
                        disabled={busy || cartBusy || checkoutBusy}
                        onClick={() => void placeCheckoutOrder()}
                      >
                        {checkoutBusy ? "Placing order…" : "Place order"}
                      </button>
                    </section>
                  )}
                </>
              )}
            </div>
          </aside>
        </div>
    </section>
  );
}
