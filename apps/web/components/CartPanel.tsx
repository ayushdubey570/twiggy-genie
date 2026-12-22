"use client";

import { useState } from "react";
import { ApiClient, Cart, Order } from "../lib/api";

function inr(n: number) {
  return "₹" + Number(n || 0).toLocaleString("en-IN");
}

function VegMark({ type }: { type: string }) {
  const cls = type === "veg" ? "veg" : type === "egg" ? "veg egg" : "veg nonveg";
  return <span className={cls} title={type} />;
}

export default function CartPanel({
  api,
  cart,
  refresh,
  onOrderPlaced,
  notify,
}: {
  api: ApiClient;
  cart: Cart | null;
  refresh: () => Promise<void>;
  onOrderPlaced: (o: Order) => void;
  notify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const [result, setResult] = useState<{ kind: "good" | "bad"; text: string } | null>(null);

  const items = cart?.items || [];

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      notify(e.message || "Something went wrong");
      setResult({ kind: "bad", text: e.message || "Something went wrong" });
    } finally {
      setBusy(false);
    }
  }

  const changeQty = (dishId: string, qty: number) =>
    run(async () => {
      if (qty <= 0) await api.removeItem(dishId);
      else await api.setQty(dishId, qty);
      setPreview(null);
      setResult(null);
      await refresh();
    });

  const startPreview = () =>
    run(async () => {
      setResult(null);
      const p = await api.preview(false);
      setPreview(p);
    });

  const placeOrder = (confirmationId: string) =>
    run(async () => {
      const order = await api.place(confirmationId);
      setPreview(null);
      setResult({ kind: "good", text: `Order ${order.id} placed — ${order.status}. ETA about ${order.eta_minutes} min.` });
      await refresh();
      onOrderPlaced(order);
    });

  const confirmHighValue = () =>
    run(async () => {
      const p = await api.preview(true);
      const order = await api.place(p.confirmation_id);
      setPreview(null);
      setResult({ kind: "good", text: `Order ${order.id} placed — ${order.status}. ETA about ${order.eta_minutes} min.` });
      await refresh();
      onOrderPlaced(order);
    });

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Your cart</h3>
        <span className="badge">{cart?.count || 0} item{cart?.count === 1 ? "" : "s"}</span>
      </div>
      {cart?.restaurant ? (
        <div className="cart-rest">
          {cart.restaurant.name} · {cart.restaurant.cuisine} · {cart.restaurant.city}
          {!cart.restaurant.is_open && <span style={{ color: "var(--bad)" }}> · closed right now</span>}
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="empty">Your cart is empty. Ask Genie for a dish, or tell it your budget and diet.</div>
      ) : (
        <div className="cart-items">
          {items.map((it) => (
            <div className="cart-item" key={it.dish_id}>
              <div>
                <div className="name">
                  <VegMark type={it.veg_type} />
                  {it.name}
                </div>
                <div className="meta">
                  {inr(it.unit_price)} each · {it.allergens.length ? `contains ${it.allergens.join(", ")}` : "no listed allergens"}
                </div>
              </div>
              <div className="stepper">
                <button disabled={busy} onClick={() => changeQty(it.dish_id, it.qty - 1)} aria-label="Decrease quantity">
                  −
                </button>
                <span>{it.qty}</span>
                <button disabled={busy} onClick={() => changeQty(it.dish_id, it.qty + 1)} aria-label="Increase quantity">
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {items.length > 0 && (
        <div className="cart-summary">
          <div className="total-row">
            <span>Total (no delivery fee)</span>
            <span>{inr(cart?.total || 0)}</span>
          </div>

          {!preview && (
            <button className="btn btn-primary" disabled={busy} onClick={startPreview}>
              {busy ? "Checking…" : "Preview order & ETA"}
            </button>
          )}

          {preview && (
            <div className={"confirm-box" + (preview.requires_reconfirmation ? "" : " good")}>
              <div>
                <strong>{inr(preview.total)}</strong> · {preview.items.map((i: any) => `${i.qty} × ${i.name}`).join(", ")}
              </div>
              <div>
                ETA <strong>{preview.eta_minutes} min</strong> ({preview.prep_minutes} min prep + {preview.travel_minutes} min travel) to {preview.address?.text}.
              </div>
              {preview.requires_reconfirmation ? (
                <>
                  <div>
                    This total is above ₹2,000. Twiggy asks you to confirm a second time before placing it.
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={confirmHighValue}>
                      Confirm again & place order
                    </button>
                    <button className="btn btn-sm" disabled={busy} onClick={() => setPreview(null)}>
                      Not now
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => placeOrder(preview.confirmation_id)}>
                    Place order
                  </button>
                  <button className="btn btn-sm" disabled={busy} onClick={() => setPreview(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}

          {result && <div className={"confirm-box " + result.kind}>{result.text}</div>}
        </div>
      )}
    </section>
  );
}
