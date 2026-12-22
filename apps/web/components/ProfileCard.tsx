"use client";

import { useEffect, useState } from "react";
import { ApiClient, Profile } from "../lib/api";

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

export default function ProfileCard({
  api,
  profile,
  onProfile,
  notify,
}: {
  api: ApiClient;
  profile: Profile;
  onProfile: (p: Profile) => void;
  notify: (msg: string) => void;
}) {
  const [diet, setDiet] = useState(profile.diet);
  const [city, setCity] = useState(profile.city || "Bengaluru");
  const [allergens, setAllergens] = useState<string[]>(profile.allergens || []);
  const [budget, setBudget] = useState<string>(profile.budget ? String(profile.budget) : "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDiet(profile.diet);
    setCity(profile.city || "Bengaluru");
    setAllergens(profile.allergens || []);
    setBudget(profile.budget ? String(profile.budget) : "");
  }, [profile]);

  function toggleAllergen(a: string) {
    setAllergens((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await api.updateMe({
        diet,
        city,
        allergens,
        budget: budget ? Number(budget) : null,
      });
      onProfile(res.user);
      notify("Profile updated. New guardrails apply immediately.");
    } catch (e: any) {
      notify(e.message || "Could not save profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Your profile</h3>
        <span className="badge">guardrails</span>
      </div>
      <div className="profile-grid">
        <div className="inline-fields">
          <div className="field">
            <label htmlFor="pc-diet">Diet</label>
            <select id="pc-diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
              {DIETS.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="pc-city">City</label>
            <select id="pc-city" value={city} onChange={(e) => setCity(e.target.value)}>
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
              <button key={a} type="button" className={"chip" + (allergens.includes(a) ? " on" : "")} onClick={() => toggleAllergen(a)}>
                {a.replace("_", " ")}
              </button>
            ))}
          </div>
        </div>
        <div className="inline-fields">
          <div className="field">
            <label htmlFor="pc-budget">Default budget (₹)</label>
            <input id="pc-budget" type="number" min={50} placeholder="e.g. 350" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </div>
          <div className="field" style={{ justifyContent: "flex-end" }}>
            <button className="btn btn-primary" disabled={saving} onClick={save}>
              {saving ? "Saving…" : "Save profile"}
            </button>
          </div>
        </div>
        <div className="note">Genie checks diet and allergens in code on every add to cart, preview and order.</div>
      </div>
    </section>
  );
}
