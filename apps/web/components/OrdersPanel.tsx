"use client";

import { useEffect, useRef, useState } from "react";
import { apiUrl, ApiClient, Order } from "../lib/api";

const STEPS = ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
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
  const liveIds = useRef<Set<string>>(new Set());

  // Live status: subscribe to each active order's SSE stream (bonus G3).
  useEffect(() => {
    if (typeof window === "undefined" || !api.token) return;
    const sources: EventSource[] = [];
    for (const o of orders) {
      if (["DELIVERED", "CANCELLED"].includes(o.status)) continue;
      const key = `${o.id}:${o.status}`;
      if (liveIds.current.has(key)) continue;
      liveIds.current.add(key);
      const es = new EventSource(apiUrl(`/api/v1/orders/${o.id}/events?token=${encodeURIComponent(api.token)}`));
      es.addEventListener("status", (ev: any) => {
        try {
          onUpdate(JSON.parse(ev.data));
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("done", (ev: any) => {
        try {
          onUpdate(JSON.parse(ev.data));
        } catch {
          /* ignore */
        }
        es.close();
      });
      es.onerror = () => {
        es.close();
        liveIds.current.delete(key);
      };
      sources.push(es);
    }
    return () => sources.forEach((s) => s.close());
  }, [orders, api, onUpdate]);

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
