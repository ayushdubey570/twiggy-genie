"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClient, Cart, Order, Profile, TOKEN_KEY } from "../lib/api";
import AuthView from "../components/AuthView";
import Chat from "../components/Chat";
import CartPanel from "../components/CartPanel";
import OrdersPanel from "../components/OrdersPanel";
import ProfileCard from "../components/ProfileCard";

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [toast, setToast] = useState("");
  const [booting, setBooting] = useState(true);
  const [conversationId, setConversationId] = useState("default");
  const toastTimer = useRef<any>(null);
  const api = useRef<ApiClient>(new ApiClient(null));

  const notify = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3200);
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      setCart(await api.current.cart());
    } catch {
      /* ignore */
    }
  }, []);

  const refreshOrders = useCallback(async () => {
    try {
      const res = await api.current.orders();
      setOrders(res.orders || []);
    } catch {
      /* ignore */
    }
  }, []);

  const handleAuth = useCallback(
    async (newToken: string, user: Profile) => {
      localStorage.setItem(TOKEN_KEY, newToken);
      api.current = new ApiClient(newToken);
      setToken(newToken);
      setProfile(user);
      setConversationId("web-" + (user.id || "guest"));
      await Promise.all([refreshCart(), refreshOrders()]);
    },
    [refreshCart, refreshOrders]
  );

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    api.current = new ApiClient(null);
    setToken(null);
    setProfile(null);
    setCart(null);
    setOrders([]);
  }, []);

  useEffect(() => {
    (async () => {
      const saved = typeof window !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
      if (saved) {
        api.current = new ApiClient(saved);
        try {
          const res = await api.current.me();
          setToken(saved);
          setProfile(res.user);
          setConversationId("web-" + (res.user.id || "guest"));
          await Promise.all([refreshCart(), refreshOrders()]);
        } catch {
          localStorage.removeItem(TOKEN_KEY);
          api.current = new ApiClient(null);
        }
      }
      setBooting(false);
    })();
  }, [refreshCart, refreshOrders]);

  const updateOrder = useCallback((o: Order) => {
    setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, ...o } : x)));
  }, []);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="logo">🛍️</div>
          <div>
            <h1>Twiggy Genie</h1>
            <p>Order food from any AI assistant, over MCP — or from Genie</p>
          </div>
        </div>
        <div className="top-actions">
          {profile && (
            <>
              <span className="pill">
                <span className="dot" /> {profile.city || "India"} · {profile.diet}
                {profile.allergens?.length ? ` · no ${profile.allergens.join(", ")}` : ""}
                {profile.budget ? ` · ₹${profile.budget}` : ""}
              </span>
              <button className="btn btn-ghost btn-sm" onClick={logout}>
                Sign out
              </button>
            </>
          )}
        </div>
      </header>

      {booting ? (
        <div className="panel panel-pad">Loading Twiggy Genie…</div>
      ) : !token || !profile ? (
        <AuthView onAuth={handleAuth} />
      ) : (
        <div className="layout">
          <Chat
            api={api.current}
            profile={profile}
            conversationId={conversationId}
            onCart={setCart}
            onOrdersChanged={refreshOrders}
            notify={notify}
          />
          <aside className="side">
            <CartPanel api={api.current} cart={cart} refresh={refreshCart} onOrderPlaced={() => refreshOrders()} notify={notify} />
            <OrdersPanel api={api.current} orders={orders} onUpdate={updateOrder} notify={notify} />
            <ProfileCard
              api={api.current}
              profile={profile}
              onProfile={(p) => {
                setProfile(p);
                refreshCart();
              }}
              notify={notify}
            />
          </aside>
        </div>
      )}

      <div className="footer-note">
        Twiggy Commerce API + MCP server · Streamable HTTP at <code>/mcp</code> · India AI Open Round 2
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
