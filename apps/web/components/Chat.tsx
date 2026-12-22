"use client";

import { useEffect, useRef, useState } from "react";
import { ApiClient, Cart, ChatMessage, ToolCall } from "../lib/api";

const SUGGESTIONS = [
  "Order something spicy under 300 that arrives in 30 minutes, no peanuts",
  "A light jain lunch",
  "Chicken biryani for two",
  "A vegetarian dinner without dairy under 350",
  "Order my usual",
  "Track my order",
];

const TOOL_LABEL: Record<string, string> = {
  search_restaurants: "searched restaurants",
  get_menu: "read menu",
  add_to_cart: "added to cart",
  view_cart: "viewed cart",
  preview_order: "previewed order",
  place_order: "placed order",
  track_order: "tracked order",
  cancel_order: "cancelled order",
};

function ToolChip({ call }: { call: ToolCall }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button
        type="button"
        className={"tool-chip " + (call.ok ? "ok" : "err")}
        onClick={() => setOpen((v) => !v)}
        title="Show tool call details"
      >
        <span>{call.ok ? "⚡" : "⚠"}</span>
        {TOOL_LABEL[call.name] || call.name}
      </button>
      {open && (
        <span className="tool-detail">
          {JSON.stringify({ tool: call.name, arguments: call.arguments, ok: call.ok, result: call.result ?? call.error }, null, 2)}
        </span>
      )}
    </span>
  );
}

export default function Chat({
  api,
  profile,
  conversationId,
  onCart,
  onOrdersChanged,
  notify,
}: {
  api: ApiClient;
  profile: any;
  conversationId: string;
  onCart: (c: Cart) => void;
  onOrdersChanged: () => Promise<void> | void;
  notify: (msg: string) => void;
}) {
  const greeting: ChatMessage = {
    role: "assistant",
    text: `Hi${profile?.name ? " " + profile.name : ""}! I'm Genie. Tell me what you feel like eating in ${profile?.city || "your city"} and I'll respect your ${profile?.diet || "any"} diet${
      profile?.allergens?.length ? `, avoid ${profile.allergens.join(", ")}` : ""
    }. I always ask before placing an order.`,
  };
  const [messages, setMessages] = useState<ChatMessage[]>([greeting]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  function patchLast(fn: (m: ChatMessage) => ChatMessage) {
    setMessages((prev) => prev.map((m, i) => (i === prev.length - 1 ? fn(m) : m)));
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text: clean }, { role: "assistant", text: "", streaming: true, toolCalls: [] }]);
    try {
      await api.chatStream(clean, conversationId, (event, data) => {
        if (event === "tool_call") {
          patchLast((m) => ({ ...m, toolCalls: [...(m.toolCalls || []), data as ToolCall] }));
        } else if (event === "message") {
          patchLast((m) => ({ ...m, text: m.text + (data.delta || "") }));
        } else if (event === "done") {
          patchLast((m) => ({ ...m, text: data.reply, toolCalls: data.tool_calls, streaming: false }));
          if (data.cart) onCart(data.cart);
          onOrdersChanged();
          if (speak && typeof window !== "undefined" && "speechSynthesis" in window) {
            const utter = new SpeechSynthesisUtterance(data.reply);
            utter.lang = "en-IN";
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(utter);
          }
        } else if (event === "error") {
          patchLast((m) => ({ ...m, text: data.message || "Something went wrong.", streaming: false }));
        }
      });
    } catch (e: any) {
      patchLast((m) => ({ ...m, text: e.message || "Genie could not reply. Is the API running?", streaming: false }));
      notify(e.message || "Chat failed");
    } finally {
      setBusy(false);
    }
  }

  function startVoice() {
    const SR = typeof window !== "undefined" ? (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition : null;
    if (!SR) {
      notify("Voice input is not supported in this browser. Use Chrome or Edge.");
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      notify("Could not hear you. Please try again.");
    };
    rec.onresult = (ev: any) => {
      const text = ev.results?.[0]?.[0]?.transcript || "";
      if (text) send(text);
    };
    recognitionRef.current = rec;
    rec.start();
  }

  return (
    <section className="panel chat">
      <div className="chat-head">
        <div>
          <h2>Genie</h2>
          <p>Natural-language ordering over the same tools as the MCP server</p>
        </div>
        <span className="pill">
          <span className="dot" /> live tool calls
        </span>
      </div>

      <div className="messages" ref={listRef}>
        {messages.map((m, i) => (
          <div className={"msg " + m.role} key={i}>
            {m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0 && (
              <div className="tools">
                {m.toolCalls.map((c, j) => (
                  <ToolChip call={c} key={j} />
                ))}
              </div>
            )}
            <div className="bubble">
              {m.text}
              {m.streaming && !m.text && (
                <span className="typing">
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="suggestions">
        {SUGGESTIONS.map((s) => (
          <button type="button" className="suggestion" key={s} disabled={busy} onClick={() => send(s)}>
            {s}
          </button>
        ))}
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <button type="button" className={"icon-btn" + (listening ? " rec" : "")} onClick={startVoice} title="Voice input" aria-label="Voice input">
          🎙
        </button>
        <button
          type="button"
          className={"icon-btn" + (speak ? " on" : "")}
          onClick={() => {
            setSpeak((v) => {
              if (v && typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
              return !v;
            });
          }}
          title="Speak replies aloud"
          aria-label="Speak replies aloud"
        >
          🔊
        </button>
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder="Tell Genie what you want to eat…"
          rows={1}
          aria-label="Message Genie"
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !input.trim()} style={{ height: 44 }}>
          {busy ? "…" : "Send"}
        </button>
      </form>
    </section>
  );
}
