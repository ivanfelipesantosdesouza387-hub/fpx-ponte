// Relay FPX ROLEPLAY <-> Assistente FPX (Cue) — servidor HTTP simples (Render).
// POST /          : consulta do servidor MTA (rp_ponte) com token
// POST /cmd       : enfileira comando (x-admin-key)
// POST /result    : resultado de um comando (x-admin-key) {id}
// POST /state     : estado do relay (x-admin-key)
// POST /responder : marca pergunta como respondida (x-admin-key) {pergunta}
const http = require("http");
const crypto = require("crypto");

const PORT = process.env.PORT || 8080;
const TOKEN = process.env.TOKEN || "";
const ADMIN_KEY = process.env.ADMIN_KEY || "";

const S = { lastSeen: 0, versao: null, servidor: null, fila: [], perguntas: {}, resultados: {}, seq: 0 };

function json(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 65536) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { resolve(null); } });
    req.on("error", () => resolve(null));
  });
}
function eq(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const path = url.pathname;
  const now = Date.now();
  if (req.method === "POST" && (path === "/" || path === "")) {
    const body = await readBody(req);
    if (!body || !TOKEN || !eq(body.token, TOKEN)) return json(res, {}, 403);
    S.lastSeen = now;
    S.versao = body.versao || S.versao;
    S.servidor = body.servidor || S.servidor;
    if (body.resposta && body.resposta.id) S.resultados[body.resposta.id] = Object.assign({}, body.resposta, { at: now });
    const ps = Array.isArray(body.perguntas) ? body.perguntas : [];
    for (const p of ps) {
      const qid = typeof p === "string" ? p : p && p.id;
      if (!qid) continue;
      const old = S.perguntas[qid];
      S.perguntas[qid] = {
        id: qid,
        nome: (p && p.nome) || (old && old.nome) || null,
        texto: (p && p.texto) || (old && old.texto) || null,
        vistos: ((old && old.vistos) || 0) + 1,
        primeiraVez: (old && old.primeiraVez) || now,
        ultimaVez: now,
        respondida: (old && old.respondida) || false,
      };
    }
    for (const k of Object.keys(S.perguntas)) if (now - S.perguntas[k].ultimaVez > 600000) delete S.perguntas[k];
    let out = {};
    if (S.fila.length > 0) {
      const cmd = S.fila.shift();
      out = { id: cmd.id, token: TOKEN, acao: cmd.acao, args: cmd.args || {} };
    }
    return json(res, out);
  }
  if (req.method === "GET" && path === "/") return json(res, { ok: true, servico: "fpx-ponte" });
  const key = req.headers["x-admin-key"];
  if (!ADMIN_KEY || !eq(String(key || ""), ADMIN_KEY)) return json(res, { erro: "nao autorizado" }, 401);
  if (req.method === "POST" && path === "/cmd") {
    const b = await readBody(req);
    if (!b || typeof b.acao !== "string") return json(res, { erro: "acao ausente" }, 400);
    S.seq++;
    const cid = "c-" + now.toString(36) + "-" + S.seq;
    S.fila.push({ id: cid, acao: b.acao, args: b.args || {} });
    if (S.fila.length > 50) S.fila = S.fila.slice(-50);
    return json(res, { id: cid });
  }
  if (req.method === "POST" && path === "/result") {
    const b = await readBody(req);
    return json(res, { id: b && b.id, resultado: (b && S.resultados[b.id]) || null });
  }
  if (req.method === "POST" && path === "/state") {
    const pend = Object.values(S.perguntas).filter((p) => !p.respondida);
    return json(res, { online: now - S.lastSeen < 15000, lastSeen: S.lastSeen, versao: S.versao, servidor: S.servidor, fila: S.fila.length, perguntas: pend, resultados: Object.keys(S.resultados).length });
  }
  if (req.method === "POST" && path === "/responder") {
    const b = await readBody(req);
    if (b && b.pergunta && S.perguntas[b.pergunta]) S.perguntas[b.pergunta].respondida = true;
    return json(res, { ok: true });
  }
  if (req.method === "POST" && path === "/limpar") { S.resultados = {}; return json(res, { ok: true }); }
  return json(res, { erro: "rota desconhecida" }, 404);
});
server.listen(PORT, "0.0.0.0", () => console.log("fpx-ponte ouvindo na porta " + PORT));
