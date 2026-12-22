/**
 * When NEXT_PUBLIC_API_URL is set (direct API calls), requests go straight to it.
 * Otherwise requests go to the same-origin Next.js proxy (/api/proxy/*), which
 * forwards to the API server listed in the server-side API_URL env var.
 */
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
export const TOKEN_KEY = "twiggy_token";

export function apiUrl(path: string) {
  return API_BASE ? API_BASE + path : "/api/proxy" + path;
}

export type Profile = {
  id?: string;
  email?: string | null;
  name?: string | null;
  diet: string;
  allergens: string[];
  city: string;
  budget: number | null;
  address?: { text: string; lat: number | null; lng: number | null };
};

export type CartItem = {
  dish_id: string;
  name: string;
  qty: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  allergens: string[];
};

export type Cart = {
  restaurant: { id: string; name: string; city: string; cuisine: string; is_open: boolean } | null;
  items: CartItem[];
  count: number;
  subtotal: number;
  total: number;
};

export type ToolCall = {
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  result?: unknown;
  error?: string;
};

export type Order = {
  id: string;
  restaurant: { id: string; name: string };
  status: string;
  items: { dish_id: string; name: string; qty: number; unit_price: number }[];
  total: number;
  eta_minutes: number;
  arriving_in_minutes: number | null;
  address: { text: string };
  placed_at: string;
  can_cancel: boolean;
  timeline: Record<string, string | null>;
};

export type ChatMessage = {
  role: "user" | "assistant";
  text: string;
  toolCalls?: ToolCall[];
  streaming?: boolean;
};

export class ApiClient {
  token: string | null;
  constructor(token: string | null) {
    this.token = token;
  }
  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }
  async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(apiUrl(path), {
      method,
      headers: this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error(data?.error?.message || `Request failed (${res.status})`);
      err.code = data?.error?.code;
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data as T;
  }
  me() {
    return this.request<{ user: Profile }>("GET", "/api/v1/me");
  }
  updateMe(patch: Partial<Profile>) {
    return this.request<{ user: Profile }>("PATCH", "/api/v1/me", patch);
  }
  cart() {
    return this.request<Cart>("GET", "/api/v1/cart");
  }
  addToCart(dish_id: string, qty = 1) {
    return this.request("POST", "/api/v1/cart/items", { dish_id, qty });
  }
  setQty(dish_id: string, qty: number) {
    return this.request("PATCH", `/api/v1/cart/items/${dish_id}`, { qty });
  }
  removeItem(dish_id: string) {
    return this.request<Cart>("DELETE", `/api/v1/cart/items/${dish_id}`);
  }
  clearCart() {
    return this.request<Cart>("DELETE", "/api/v1/cart");
  }
  preview(confirmHighValue = false) {
    return this.request<any>("POST", "/api/v1/orders/preview", { confirm_high_value: confirmHighValue });
  }
  place(confirmation_id: string) {
    return this.request<Order>("POST", "/api/v1/orders", { confirmation_id });
  }
  orders() {
    return this.request<{ orders: Order[]; count: number }>("GET", "/api/v1/orders");
  }
  track(id: string) {
    return this.request<Order>("GET", `/api/v1/orders/${id}/track`);
  }
  cancel(id: string) {
    return this.request<Order>("POST", `/api/v1/orders/${id}/cancel`, {});
  }
  /** Streams Genie's reply over SSE. onEvent receives (eventName, data). */
  async chatStream(message: string, conversationId: string, onEvent: (event: string, data: any) => void) {
    const res = await fetch(apiUrl("/api/v1/genie/chat"), {
      method: "POST",
      headers: { ...this.headers(), Accept: "text/event-stream" },
      body: JSON.stringify({ message, conversation_id: conversationId, stream: true }),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as any)?.error?.message || `Chat failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const raw = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        let event = "message";
        let data = "";
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        if (!data) continue;
        try {
          onEvent(event, JSON.parse(data));
        } catch {
          /* ignore malformed chunk */
        }
      }
    }
  }
}
