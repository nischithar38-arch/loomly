
// Loomly server: serves the website and runs the AI stylist.
// Node.js 18+ required. No npm packages needed.

const http = require("http");
const fs = require("fs");
const path = require("path");

// Load local .env file
try {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);

    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2]
        .trim()
        .replace(/^["']+|["']+$/g, "")
        .trim();
    }
  }
} catch {}

// Configuration
const PORT = process.env.PORT || 3000;
const MODEL = process.env.AI_MODEL || "claude-sonnet-5-5";

const GEMINI_KEY = (process.env.GEMINI_API_KEY || "")
  .replace(/["'\s]/g, "");

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-flash-latest";

const GEMINI_URL =
  process.env.GEMINI_URL ||
  "https://generativelanguage.googleapis.com/v1beta";

const API =
  process.env.ANTHROPIC_URL ||
  "https://api.anthropic.com/v1/messages";

// Load products
const products = JSON.parse(
  fs.readFileSync("public/products.json", "utf8")
);

const types = {
  ".html": "text/html",
  ".json": "application/json",
  ".js": "text/javascript",
  ".css": "text/css"
};

// Safe JSON response
function send(res, code, obj) {
  const status =
    Number.isInteger(code) && code >= 400 && code <= 599
      ? code
      : 500;

  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });

  res.end(JSON.stringify(obj));
}

// Gemini request with one retry for temporary server errors
async function callGemini(prompt) {
  let data;

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(
      `${GEMINI_URL}/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",
        signal: AbortSignal.timeout(90000),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_KEY
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: prompt }]
            }
          ],
          generationConfig: {
            responseMimeType: "application/json"
          }
        })
      }
    );

    data = await response.json().catch(() => ({}));

    if (response.ok) {
      return (data.candidates?.[0]?.content?.parts || [])
        .map(part => part.text || "")
        .join("");
    }

    const temporaryErrors = [429, 500, 503];

    if (!temporaryErrors.includes(response.status) || attempt === 1) {
      throw Object.assign(
        new Error(
          data?.error?.message || "Gemini request failed"
        ),
        { status: 502 }
      );
    }

    console.log(
      `Gemini temporary error ${response.status}. Retrying once...`
    );

    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  throw Object.assign(new Error("Gemini request failed"), {
    status: 502
  });
}

// AI Stylist
async function stylist({ occasion, who, budget }) {
  if (!GEMINI_KEY && !process.env.ANTHROPIC_API_KEY) {
    throw Object.assign(
      new Error("No AI API key configured."),
      { status: 400 }
    );
  }

  if (!occasion || typeof occasion !== "string") {
    throw Object.assign(
      new Error("Tell me the occasion first."),
      { status: 400 }
    );
  }

  const list = products
    .map(p => `${p.id}|${p.name}|${p.for}|${p.cat}|${p.price}`)
    .join("\n");

  const prompt = `You are a stylist for an Indian fashion store.

Choose an outfit ONLY from this catalog:
${list}

Occasion: ${occasion.slice(0, 200)}
For: ${who}
Budget: Rs ${budget} maximum total.

Rules:
- Pick 3-6 items that work together.
- Include one top or a dress.
- Include a bottom if there is no dress.
- Include shoes and optional layers or extras.
- Total must not exceed the budget.
- Use only IDs from the catalog.

Reply with ONLY JSON:
{"ids":[numbers],"why":"two friendly sentences","tip":"one styling tip"}`;

  let text;

  if (GEMINI_KEY) {
    // Google Gemini
    text = await callGemini(prompt);
  } else {
    // Anthropic Claude
    const response = await fetch(API, {
      method: "POST",
      signal: AbortSignal.timeout(40000),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1000,
        messages: [
          {
            role: "user",
            content: prompt
          }
        ]
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw Object.assign(
        new Error(data?.error?.message || "AI request failed"),
        { status: 502 }
      );
    }

    text = (data.content || [])
      .filter(block => block.type === "text")
      .map(block => block.text)
      .join("");
  }

  // Parse AI response
  let result;

  try {
    result = JSON.parse(
      text.replace(/```json|```/g, "").trim()
    );
  } catch {
    throw Object.assign(
      new Error("The AI returned an invalid response. Please try again."),
      { status: 502 }
    );
  }

  const ids = [
    ...new Set((result.ids || []).map(Number))
  ]
    .filter(id => products.some(product => product.id === id))
    .slice(0, 6);

  if (!ids.length) {
    throw Object.assign(
      new Error("The stylist found nothing suitable. Try again."),
      { status: 502 }
    );
  }

  return {
    ids,
    why: String(result.why || ""),
    tip: String(result.tip || "")
  };
}

// Create HTTP server
http.createServer(async (req, res) => {
  try {
    // AI Stylist API
    if (req.method === "POST" && req.url === "/api/stylist") {
      let body = "";

      for await (const chunk of req) {
        body += chunk;

        if (body.length > 5000) {
          return send(res, 413, {
            error: "Request too large."
          });
        }
      }

      const input = JSON.parse(body || "{}");

      const result = await stylist({
        occasion: input.occasion,
        who: ["Women", "Men", "Anyone"].includes(input.who)
          ? input.who
          : "Anyone",
        budget: Math.max(
          500,
          Math.min(100000, +input.budget || 4000)
        )
      });

      return send(res, 200, result);
    }

    // Serve website files
    const requestedPath = decodeURIComponent(
      req.url.split("?")[0]
    );

    const publicDir = path.resolve("public");
    const file = path.resolve(
      publicDir,
      requestedPath === "/" ? "index.html" : "." + requestedPath
    );

    if (
      file !== publicDir &&
      !file.startsWith(publicDir + path.sep)
    ) {
      return send(res, 403, { error: "Access denied." });
    }

    fs.readFile(file, (error, content) => {
      if (error) {
        return send(res, 404, {
          error: "Not found."
        });
      }

      res.writeHead(200, {
        "Content-Type":
          types[path.extname(file)] || "text/plain"
      });

      res.end(content);
    });

  } catch (error) {
    console.error("Request error:", error);

    const status =
      Number.isInteger(error.status) &&
      error.status >= 400 &&
      error.status <= 599
        ? error.status
        : 500;

    let message = error.message || "Something went wrong.";

    if (
      error.name === "TimeoutError" ||
      error.name === "AbortError"
    ) {
      message = "The AI took too long to answer. Please try again.";
    }

    send(res, status, {
      error: message
    });
  }

}).listen(PORT, () => {
  console.log(`Loomly running on port ${PORT}`);

  if (GEMINI_KEY) {
    console.log(
      `Gemini key found (${GEMINI_KEY.length} characters).`
    );
    console.log(`Gemini model: ${GEMINI_MODEL}`);
    console.log("AI ON: Gemini configured.");
  } else if (process.env.ANTHROPIC_API_KEY) {
    console.log("AI ON: Claude configured.");
  } else {
    console.log("AI OFF: No API key found.");
  }
});

