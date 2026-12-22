"use client";

import { useEffect, useRef, useState } from "react";
import { apiUrl, ApiClient, Order } from "../lib/api";

const STEPS = ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const TERMINAL = ["DELIVERED", "CANCELLED"];
const LABEL: Record<string, string> = {
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export default function OrdersPanel({
  api,
  orders,
  onUpdate,
  notify,
}: {
  api: ApiClient;
  orders: Order[];
  onUpdate: (o: Order) => void;
  notify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const liveIds = useRef<Set<string>>(new Set());
  const ordersRef = useRef(orders);
  ordersRef.current = orders;

  // Only active order ids are dependencies: a status change (ACCEPTED -> PREPARING)
  // must not re-run this effect, or the cleanup would close the open SSE stream.
  const activeIds = orders
    .filter((o) => !TERMINAL.includes(o.status))
    .map((o) => o.id)
    .join(",");

  // Live status: subscribe to each active order's SSE stream (bonus G3).
  useEffect(() => {
    if (typeof window === "undefined" || !api.token) return;
    const sources: { id: string; es: EventSource }[] = [];
    const retries: ReturnType<typeof setTimeout>[] = [];
    for (const id of activeIds ? activeIds.split(",") : []) {
      if (liveIds.current.has(id)) continue;
      liveIds.current.add(id);
      const es = new EventSource(apiUrl(`/api/v1/orders/${id}/events?token=${encodeURIComponent(api.token)}`));
      const apply = (ev: MessageEvent) => {
        try {
          onUpdate(JSON.parse(ev.data));
        } catch {
          /* ignore */
        }
      };
      es.addEventListener("status", apply);
      es.addEventListener("done", (ev) => {
        apply(ev as MessageEvent);
        es.close();
        liveIds.current.delete(id);
      });
      es.onerror = () => {
        es.close();
        liveIds.current.delete(id);
        const cur = ordersRef.current.find((o) => o.id === id);
        // Retry once the network is back, unless the order already finished.
        if (cur && !TERMINAL.includes(cur.status)) {
          retries.push(setTimeout(() => setTick((t) => t + 1), 3000));
        }
      };
      sources.push({ id, es });
    }
    return () => {
      retries.forEach(clearTimeout);
      sources.forEach(({ id, es }) => {
        es.close();
        liveIds.current.delete(id);
      });
    };
  }, [activeIds, tick, api, onUpdate]);

  async function cancel(o: Order) {
    setBusy(o.id);
    try {
      const updated = await api.cancel(o.id);
      onUpdate(updated);
      notify(`Order ${o.id} cancelled.`);
    } catch (e: any) {
      notify(e.message || "Could not cancel the order");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Orders</h3>
        <span className="badge">{orders.length}</span>
      </div>
      {orders.length === 0 ? (
        <div className="empty">No orders yet. Place an order from the cart or just tell Genie “yes” after it asks to confirm.</div>
      ) : (
        orders.map((o) => {
          const idx = STEPS.indexOf(o.status);
          const cancelled = o.status === "CANCELLED";
          return (
            <div className="order" key={o.id}>
              <div className="order-title">
                <span>{o.restaurant.name}</span>
                <span className={"status-tag " + o.status}>{LABEL[o.status] || o.status}</span>
              </div>
              <div className="order-meta">
                {o.id} · {o.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} · ₹{o.total}
              </div>
              <div className="steps" aria-label="Order progress">
                {STEPS.map((s, i) => (
                  <span key={s} className={"step" + (cancelled ? "" : i <= idx ? " done" : "")} />
                ))}
              </div>
              <div className="status-line">
                <span className="order-meta">
                  {cancelled
                    ? "Cancelled — nothing was charged."
                    : o.status === "DELIVERED"
                      ? "Delivered. Enjoy your meal!"
                      : o.arriving_in_minutes != null
                        ? `Arriving in about ${o.arriving_in_minutes} min (ETA ${o.eta_minutes} min total)`
                        : ""}
                </span>
                {o.can_cancel && (
                  <button className="btn btn-danger btn-sm" disabled={busy === o.id} onClick={() => cancel(o)}>
                    {busy === o.id ? "Cancelling…" : "Cancel"}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
