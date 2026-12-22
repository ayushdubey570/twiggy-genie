"use client";

import { useState } from "react";
import { apiUrl, Profile } from "../lib/api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = [
  { value: "veg", label: "Vegetarian" },
  { value: "nonveg", label: "Non-veg" },
  { value: "jain", label: "Jain" },
  { value: "egg", label: "Egg" },
  { value: "vegan", label: "Vegan" },
  { value: "any", label: "No restriction" },
];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

async function post(path: string, body: unknown) {
  const res = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Request failed (${res.status})`);
  return data;
}

export default function AuthView({ onAuth }: { onAuth: (token: string, user: Profile) => void }) {
  const [tab, setTab] = useState<"guest" | "login" | "signup">("guest");
  const [diet, setDiet] = useState("veg");
  const [city, setCity] = useState("Bengaluru");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("500");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function toggleAllergen(a: string) {
    setAllergens((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]));
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const profile = { diet, city, allergens, budget: budget ? Number(budget) : null };
      let data: any;
      if (tab === "guest") data = await post("/api/v1/token", { profile });
      else if (tab === "signup") data = await post("/api/v1/auth/signup", { email, password, name, ...profile });
      else data = await post("/api/v1/auth/login", { email, password });
      onAuth(data.token, data.user);
    } catch (e: any) {
      setError(e.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="hero">
        <div className="kicker">Twiggy Genie · India AI Open Round 2</div>
        <h2>Order food from any AI assistant, or from Genie.</h2>
        <p>
          Genie is Twiggy&apos;s own chat agent. It searches 120 restaurants and 3,000 dishes across 6 Indian cities, respects your diet,
          allergens and budget, shows every tool call, and never places an order without your confirmation.
        </p>
        <ul>
          <li>Same tools power the live MCP server at <code>/mcp</code></li>
          <li>Guardrails in code: veg, Jain, egg, vegan, allergen and budget checks</li>
          <li>Orders above ₹2,000 need a second confirmation</li>
          <li>Live cart, live order tracking, and preference memory (“order my usual”)</li>
        </ul>
      </div>

      <div className="panel auth-card">
        <div className="tabs">
          <button type="button" className={tab === "guest" ? "active" : ""} onClick={() => setTab("guest")}>
            Try as guest
          </button>
          <button type="button" className={tab === "login" ? "active" : ""} onClick={() => setTab("login")}>
            Log in
          </button>
          <button type="button" className={tab === "signup" ? "active" : ""} onClick={() => setTab("signup")}>
            Sign up
          </button>
        </div>

        {tab === "signup" && (
          <>
            <div className="field">
              <label htmlFor="av-name">Name</label>
              <input id="av-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            </div>
          </>
        )}
        {tab !== "guest" && (
          <>
            <div className="field">
              <label htmlFor="av-email">Email</label>
              <input id="av-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            </div>
            <div className="field">
              <label htmlFor="av-pass">Password</label>
              <input
                id="av-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                autoComplete={tab === "signup" ? "new-password" : "current-password"}
              />
            </div>
          </>
        )}

        {tab !== "login" && (
          <>
            <div className="row">
              <div className="field">
                <label htmlFor="av-diet">Diet</label>
                <select id="av-diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
                  {DIETS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="av-city">City</label>
                <select id="av-city" value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="field">
              <label>Allergens to avoid</label>
              <div className="chips">
                {ALLERGENS.map((a) => (
                  <button type="button" key={a} className={"chip" + (allergens.includes(a) ? " on" : "")} onClick={() => toggleAllergen(a)}>
                    {a.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="av-budget">Default budget (₹, optional)</label>
              <input id="av-budget" type="number" min={50} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g. 350" />
            </div>
          </>
        )}

        {error && <div className="form-error">{error}</div>}

        <button className="btn btn-primary" onClick={submit} disabled={busy} style={{ justifyContent: "center", padding: "11px 14px" }}>
          {busy ? "Please wait…" : tab === "guest" ? "Start ordering as guest" : tab === "signup" ? "Create account & start" : "Log in"}
        </button>
        <div className="note">
          {tab === "guest"
            ? "Guest mode creates a temporary profile and an API/MCP bearer token — same as POST /api/v1/token."
            : "Your account keeps your profile, cart and order history across sessions."}
        </div>
      </div>
    </div>
  );
}
