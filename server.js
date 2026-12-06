// Loomly server: serves the website and runs the AI stylist (Gemini or Claude). No npm packages needed (Node 18+).
const http = require("http"), fs = require("fs"), path = require("path");
try {
  for (const l of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']+|["']+$/g, "").trim();
  }
} catch {}
const PORT = process.env.PORT || 3000;
const MODEL = process.env.AI_MODEL || "claude-sonnet-5-5";
const GEMINI_KEY = (process.env.GEMINI_API_KEY || "").replace(/["'\s]/g, "");
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest"; // change in .env if Google renames it
const GEMINI_URL = process.env.GEMINI_URL || "https://generativelanguage.googleapis.com/v1beta";
const API = process.env.ANTHROPIC_URL || "https://api.anthropic.com/v1/messages";
const products = JSON.parse(fs.readFileSync("public/products.json", "utf8"));
const types = { ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".css": "text/css" };

function send(res, code, obj) { const status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(obj)); }

async function stylist({ occasion, who, budget }) {
  if (!GEMINI_KEY && !process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error("No API key yet. Add GEMINI_API_KEY (or ANTHROPIC_API_KEY) to your .env file and restart."), { code: 400 });
  if (!occasion || typeof occasion !== "string") throw Object.assign(new Error("Tell me the occasion first."), { code: 400 });
  const list = products.map(p => `${p.id}|${p.name}|${p.for}|${p.cat}|${p.price}`).join("\n");
  const prompt = `You are a stylist for an Indian fashion store. Choose an outfit ONLY from this catalog (id|name|for|category|price in rupees):\n${list}\n\nOccasion: ${occasion.slice(0, 200)}\nFor: ${who}\nBudget: Rs ${budget} maximum total.\nRules: pick 3-6 items that work together (one top or a dress, a bottom if no dress, shoes, optional layer/extras). Total must not exceed the budget. Use only ids from the catalog.\nReply with ONLY JSON: {"ids":[numbers],"why":"two friendly sentences","tip":"one styling tip"}`;
  let text;
  if (GEMINI_KEY) {
    // Google Gemini
    const r = await fetch(`${GEMINI_URL}/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(40000),
      headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json" } }),
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || "Gemini request failed"), { code: 502 });
    text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
  } else {
    // Anthropic Claude
    const r = await fetch(API, {
      method: "POST", signal: AbortSignal.timeout(40000),
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1000, messages: [{ role: "user", content: prompt }] }),
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || "AI request failed"), { code: 502 });
    text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
  }
  const j = JSON.parse(text.replace(/```json|```/g, "").trim());
  const ids = [...new Set((j.ids || []).map(Number))].filter(i => products.some(p => p.id === i)).slice(0, 6);
  if (!ids.length) throw Object.assign(new Error("The stylist found nothing suitable. Try again."), { code: 502 });
  return { ids, why: String(j.why || ""), tip: String(j.tip || "") };
}

http.createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/stylist") {
      let body = ""; for await (const c of req) { body += c; if (body.length > 5000) return send(res, 413, { error: "Too big" }); }
      const b = JSON.parse(body || "{}");
      return send(res, 200, await stylist({ occasion: b.occasion, who: ["Women", "Men", "Anyone"].includes(b.who) ? b.who : "Anyone", budget: Math.max(500, Math.min(100000, +b.budget || 4000)) }));
    }
    const file = path.join("public", req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
    if (!path.resolve(file).startsWith(path.resolve("public"))) return send(res, 403, { error: "No" });
    fs.readFile(file, (e, d) => { if (e) return send(res, 404, { error: "Not found" }); res.writeHead(200, { "Content-Type": types[path.extname(file)] || "text/plain" }); res.end(d); });
  } catch (e) { send(res, e.code || 500, { error: e.code ? e.message : e.name === "TimeoutError" ? "The AI took too long to answer. Please try again." : "Something went wrong. Please try again." }); }
}).listen(PORT, async () => {
  const mask = k => k.slice(0, 4) + "..." + k.slice(-2) + " (" + k.length + " characters)";
  console.log(`Loomly running → http://localhost:${PORT}`);
  if (GEMINI_KEY) {
    console.log("Gemini key found: " + mask(GEMINI_KEY));
    if (!/^(AIza|AQ\.)/.test(GEMINI_KEY)) console.log("WARNING: Gemini keys from aistudio.google.com/apikey start with AQ. or AIza. Check what you pasted.");
    console.log(`Testing the key with Google (model ${GEMINI_MODEL}). Please wait up to 25 seconds, do not close this window...`);
    try {
      const r = await fetch(`${GEMINI_URL}/models/${GEMINI_MODEL}:generateContent`, { method: "POST", signal: AbortSignal.timeout(25000), headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_KEY }, body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with the word OK" }] }] }) });
      const d = await r.json();
      console.log(r.ok ? "AI ON: Gemini key works ✔" : "AI OFF: Google rejected the key/model: " + (d?.error?.message || r.status));
    } catch (e) { console.log(e.name === "TimeoutError" ? "AI OFF: Google did not answer within 25 seconds (slow internet, firewall or VPN?). The shop still works; try Style me anyway." : "Could not reach Google to test the key (check your internet): " + e.message); }
  } else if (process.env.ANTHROPIC_API_KEY) console.log("AI ON: Claude (key found, not tested)");
  else console.log("AI OFF: no key found. Create a file named .env next to server.js containing:  GEMINI_API_KEY=your-key");
});
