// Voice Jarvis MVP — zero-dependency Node server.
// Serves the static popup UI and exposes a single /api/ask endpoint that
// runs Claude Code (the `claude` CLI, headless) as the "brain" and returns
// a short spoken-friendly reply.

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { randomUUID } = require("crypto");

const PORT = process.env.PORT || 8787;
const PUBLIC_DIR = path.join(__dirname, "public");
const STT_PORT = process.env.STT_PORT || 8788; // self-hosted Whisper service

// Codex (ChatGPT) transcription — preferred when the user is logged into Codex.
// Reuses the repo's existing bridge script and the token in ~/.codex/auth.json.
const CODEX_AUTH_FILE = path.join(os.homedir(), ".codex", "auth.json");
const CODEX_TRANSCRIBE_PY = path.join(__dirname, "..", "scripts", "codex_transcribe.py");

// Skyreverse screen actor (Rust computer-use). Jarvis keeps chatting and
// doing CLI work; screen driving is delegated here behind an explicit gate.
const skyreverse = require("./skyreverse");

// The Codex ASR endpoint only accepts a 2-letter code or empty (BCP-47 breaks it).
function toShortLang(lang) {
  if (!lang || lang === "auto") return "";
  return lang.split("-")[0].toLowerCase();
}

// True when Codex is logged in with a ChatGPT OAuth token (not API-key auth).
function codexAvailable() {
  try {
    const parsed = JSON.parse(fs.readFileSync(CODEX_AUTH_FILE, "utf8"));
    return Boolean(parsed?.tokens?.access_token) && fs.existsSync(CODEX_TRANSCRIBE_PY);
  } catch {
    return false;
  }
}

// Transcribe via the Codex bridge script. Resolves { text }, rejects on failure
// so the caller can fall back to local Whisper.
function codexTranscribe(audioBuffer, lang) {
  return new Promise((resolve, reject) => {
    const tmp = path.join(os.tmpdir(), `vj-codex-${randomUUID()}.webm`);
    fs.writeFile(tmp, audioBuffer, (writeErr) => {
      if (writeErr) return reject(writeErr);
      const proc = spawn("python3", [CODEX_TRANSCRIBE_PY]);
      let out = "";
      let err = "";
      proc.stdout.on("data", (d) => (out += d));
      proc.stderr.on("data", (d) => (err += d));
      proc.on("error", (e) => {
        fs.rm(tmp, { force: true }, () => {});
        reject(e);
      });
      proc.on("close", () => {
        fs.rm(tmp, { force: true }, () => {});
        let result;
        try {
          result = JSON.parse(out);
        } catch {
          return reject(new Error("bad Codex response: " + (out || err).slice(0, 200)));
        }
        if (result.error) return reject(new Error(result.error));
        resolve({ text: (result.text || "").trim() });
      });
      proc.stdin.write(
        JSON.stringify({
          file_path: tmp,
          file_name: "audio.webm",
          content_type: "audio/webm;codecs=opus",
          language: toShortLang(lang),
          duration_ms: 0,
        })
      );
      proc.stdin.end();
    });
  });
}

// Map a BCP-47 code (or "auto") to the reply-language instruction.
const LANG_NAMES = {
  "en-US": "English",
  "vi-VN": "Vietnamese",
  "es-ES": "Spanish",
  "fr-FR": "French",
  "ja-JP": "Japanese",
  "ko-KR": "Korean",
  "zh-CN": "Chinese",
};

function languageInstruction(lang) {
  if (!lang || lang === "auto") {
    return "Reply in the SAME language the user spoke.";
  }
  const name = LANG_NAMES[lang];
  return name ? `Always reply in ${name}.` : "Reply in the SAME language the user spoke.";
}

// Keep replies short so they sound natural when spoken aloud.
function buildSystemPrompt(lang) {
  return [
    "You are Jarvis, a concise voice assistant.",
    languageInstruction(lang),
    "Keep answers to 1-3 short sentences — they will be read aloud by a speech engine.",
    "No markdown, no bullet points, no code blocks. Plain spoken sentences only.",
  ].join(" ");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function serveStatic(req, res) {
  let urlPath = req.url === "/" ? "/index.html" : req.url;
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  // Prevent path traversal outside PUBLIC_DIR.
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}

// One persistent Claude Code conversation for the whole server lifetime, so
// Jarvis keeps context across turns instead of starting fresh each question.
let sessionId = null;

// Run the Claude Code CLI headless and resolve with its text result. The first
// call creates a session; later calls resume it via --resume <id>.
function askClaude(userText, lang) {
  return new Promise((resolve, reject) => {
    // Full-permission session: Jarvis runs tools without confirmation prompts so
    // spoken orders execute end-to-end. Each `-p` is a fresh process, so the flag
    // must be passed every turn (not just on session creation).
    const args = ["-p", userText, "--output-format", "json", "--dangerously-skip-permissions"];
    if (sessionId) {
      args.push("--resume", sessionId);
    } else {
      // System prompt only needs to be set when the session is created.
      args.push("--append-system-prompt", buildSystemPrompt(lang));
    }
    const child = spawn("claude", args, { cwd: __dirname });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        return reject(new Error(stderr || `claude exited with code ${code}`));
      }
      try {
        const parsed = JSON.parse(stdout);
        if (parsed.session_id) sessionId = parsed.session_id; // remember for next turn
        resolve((parsed.result || "").trim());
      } catch (e) {
        // Fall back to raw stdout if it wasn't JSON.
        resolve(stdout.trim());
      }
    });
  });
}

// Forward recorded audio bytes to the local Whisper service and return its JSON.
function transcribe(audioBuffer, lang) {
  return new Promise((resolve, reject) => {
    const query = lang ? `?lang=${encodeURIComponent(lang)}` : "";
    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: STT_PORT,
        path: `/transcribe${query}`,
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": audioBuffer.length,
        },
      },
      (proxyRes) => {
        let data = "";
        proxyRes.on("data", (d) => (data += d));
        proxyRes.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error("bad STT response: " + data.slice(0, 200)));
          }
        });
      }
    );
    proxyReq.on("error", (e) =>
      reject(new Error("STT service unreachable (is stt_server.py running?): " + e.message))
    );
    proxyReq.write(audioBuffer);
    proxyReq.end();
  });
}

const server = http.createServer((req, res) => {
  // Start a fresh conversation — drops the remembered session.
  if (req.method === "POST" && req.url === "/api/reset") {
    sessionId = null;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // Speech-to-text: raw audio body in, transcript out.
  if (req.method === "POST" && req.url.startsWith("/api/stt")) {
    const lang = new URL(req.url, "http://x").searchParams.get("lang");
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > 25e6) req.destroy(); // guard: cap audio at ~25MB
    });
    req.on("end", async () => {
      const audio = Buffer.concat(chunks);
      // Prefer Codex (ChatGPT) transcription when logged in; fall back to local
      // Whisper if Codex is unavailable or the request fails.
      try {
        let result;
        let engine;
        if (codexAvailable()) {
          try {
            result = await codexTranscribe(audio, lang);
            engine = "codex";
          } catch (codexErr) {
            console.warn("[/api/stt] Codex failed, falling back to Whisper:", codexErr.message);
            result = await transcribe(audio, lang);
            engine = "whisper (codex fallback)";
          }
        } else {
          result = await transcribe(audio, lang);
          engine = "whisper";
        }
        console.log(`[/api/stt] engine=${engine} text=${JSON.stringify(result.text || "")}`);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...result, engine }));
      } catch (err) {
        console.error("[/api/stt]", err.message);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // Screen-action gate state: the UI enables its screen button from this.
  if (req.method === "GET" && req.url === "/api/status") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ screenAction: skyreverse.gateStatus() }));
    return;
  }

  // Stop a running screen action.
  if (req.method === "DELETE" && req.url === "/api/act") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ stopped: skyreverse.stopScreenAction() }));
    return;
  }

  // Run one skyreverse screen session. Jarvis (chat + CLI) stays usable;
  // the model inside skyreverse drives the mouse and keyboard.
  if (req.method === "POST" && req.url === "/api/act") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on("end", async () => {
      try {
        const { prompt, wait, mic } = JSON.parse(body || "{}");
        if (!prompt || !String(prompt).trim()) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "empty prompt" }));
        }
        const result = await skyreverse.runScreenAction(String(prompt).trim(), {
          wait,
          mic: mic === true,
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err) {
        const status =
          err.code === "BUSY" ? 409 : err.code === "MISSING" ? 503 : 403;
        console.error("[/api/act]", err.message);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (req.method === "POST" && req.url === "/api/ask") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy(); // guard against oversized payloads
    });
    req.on("end", async () => {
      try {
        const { text, lang } = JSON.parse(body || "{}");
        if (!text || !text.trim()) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "empty text" }));
        }
        const reply = await askClaude(text.trim(), lang);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ reply }));
      } catch (err) {
        console.error("[/api/ask]", err.message);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  serveStatic(req, res);
});

// Launch the self-hosted Whisper STT service as a child process so a single
// `node server.js` boots the whole stack.
const stt = spawn("python3", [path.join(__dirname, "stt_server.py")], {
  env: { ...process.env, STT_PORT: String(STT_PORT) },
});
stt.stdout.on("data", (d) => process.stdout.write(`[stt] ${d}`));
stt.stderr.on("data", (d) => process.stderr.write(`[stt] ${d}`));
stt.on("error", (e) => console.error("[stt] failed to start:", e.message));
process.on("exit", () => {
  stt.kill();
  skyreverse.stopScreenAction(); // never leave a detached driver on the mouse
});
process.on("SIGINT", () => {
  stt.kill();
  skyreverse.stopScreenAction();
  process.exit(0);
});

server.listen(PORT, () => {
  console.log(`Voice Jarvis MVP running → http://localhost:${PORT}`);
  const gate = skyreverse.gateStatus();
  console.log(
    `Screen action (skyreverse): ${gate.enabled ? "ENABLED" : "disabled — " + gate.reason}`
  );
  console.log(
    codexAvailable()
      ? "STT engine: Codex (ChatGPT) — preferred; Whisper stays ready as fallback."
      : "STT engine: local Whisper (Codex not logged in)."
  );
  console.log(`Whisper STT loading on port ${STT_PORT} (first request waits for model)...`);
});
