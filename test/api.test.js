// Testes de ponta a ponta da API, com o repositório em memória.
// Rodar: npm test
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { criarApp } from "../src/app.js";
import { criarRepositorioMemoria } from "../src/repositorios/memoria.js";
import { configDeTeste, tokenAntigoDe, tokenDe } from "./tokens.js";

const config = configDeTeste();
const repo = criarRepositorioMemoria();
let servidor;
let base;

async function chamar(metodo, caminho, { corpo, token } = {}) {
  const headers = {};
  if (corpo !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(base + caminho, {
    method: metodo,
    headers,
    body: corpo === undefined ? undefined : typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
  const texto = await r.text();
  return { status: r.status, dados: texto ? JSON.parse(texto) : null, headers: r.headers };
}

before(async () => {
  servidor = criarApp({ repo, config }).listen(0);
  await new Promise((ok) => servidor.once("listening", ok));
  base = `http://localhost:${servidor.address().port}`;
});
after(() => servidor.close());

describe("autenticação (conta única)", () => {
  test("aceita o token da contas-api para este app", async () => {
    const r = await chamar("GET", "/auth/eu", { token: tokenDe("JOAO EMANOEL") });
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.usuario, { id: "JOAO EMANOEL", nome: "JOAO EMANOEL" });
  });

  test("o token antigo desta API vale até vencer", async () => {
    assert.equal((await chamar("GET", "/listas", { token: tokenAntigoDe("JOAO EMANOEL") })).status, 200);
    assert.equal((await chamar("GET", "/listas", { token: tokenAntigoDe("JOAO EMANOEL", { expiresIn: -10 }) })).status, 401);
  });

  test("login e cadastro daqui pedem para atualizar o app", async () => {
    const r = await chamar("POST", "/auth/login", { corpo: { nome: "JOAO EMANOEL", senha: "segredo1" } });
    assert.equal(r.status, 410);
    assert.match(r.dados.erro, /Atualize o app/);
    assert.equal((await chamar("POST", "/auth/cadastro", { corpo: { nome: "Novo", senha: "segredo1" } })).status, 410);
  });

  test("recusa token ausente, de outra chave, de outro app, vencido, alg none e HS256 com a chave pública", async () => {
    assert.equal((await chamar("GET", "/listas")).status, 401);
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const outraChave = jwt.sign({ nome: "X" }, privateKey, { algorithm: "ES256", subject: "X", issuer: "contas-api", audience: "listas" });
    assert.equal((await chamar("GET", "/listas", { token: outraChave })).status, 401);
    assert.equal((await chamar("GET", "/listas", { token: tokenDe("X", { audience: "questoes" }) })).status, 401);
    assert.equal((await chamar("GET", "/listas", { token: tokenDe("X", { expiresIn: -10 }) })).status, 401);
    const semAssinatura = jwt.sign({ nome: "X" }, null, { subject: "X", issuer: "contas-api", audience: "listas", algorithm: "none" });
    assert.equal((await chamar("GET", "/listas", { token: semAssinatura })).status, 401);
    const confusao = jwt.sign({ nome: "X" }, config.chavePublica, { algorithm: "HS256", subject: "X", issuer: "contas-api", audience: "listas" });
    assert.equal((await chamar("GET", "/listas", { token: confusao })).status, 401);
    const deOutroApp = jwt.sign({ nome: "X" }, config.segredo, { subject: "X", issuer: "extrato-api" });
    assert.equal((await chamar("GET", "/listas", { token: deOutroApp })).status, 401);
  });
});

describe("listas e itens", () => {
  let token;
  let outroToken;

  before(async () => {
    token = tokenDe("JOAO EMANOEL");
    outroToken = tokenDe("MARIA");
  });

  test("ciclo completo: criar, adicionar, marcar, remover item e excluir lista", async () => {
    const criada = await chamar("POST", "/listas", { token, corpo: { nome: " mercado " } });
    assert.equal(criada.status, 201);
    assert.equal(criada.dados.nome, "MERCADO");
    const id = criada.dados.id;

    let r = await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: "arroz" } });
    assert.equal(r.status, 200);
    r = await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: "feijão" } });
    assert.deepEqual(r.dados.itens.map((i) => i.nome), ["ARROZ", "FEIJÃO"]);

    const repetido = await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: "Arroz" } });
    assert.equal(repetido.status, 409);

    const arroz = r.dados.itens[0];
    r = await chamar("PATCH", `/listas/${id}/itens/${arroz.id}`, { token, corpo: { marcado: true } });
    assert.equal(r.dados.itens[0].marcado, true);
    assert.equal((await chamar("PATCH", `/listas/${id}/itens/${arroz.id}`, { token, corpo: { marcado: "sim" } })).status, 400);

    r = await chamar("DELETE", `/listas/${id}/itens/${arroz.id}`, { token });
    assert.deepEqual(r.dados.itens.map((i) => i.nome), ["FEIJÃO"]);
    assert.equal((await chamar("DELETE", `/listas/${id}/itens/${arroz.id}`, { token })).status, 404);

    assert.equal((await chamar("GET", "/listas", { token })).dados.length, 1);
    assert.equal((await chamar("DELETE", `/listas/${id}`, { token })).status, 204);
    assert.equal((await chamar("GET", `/listas/${id}`, { token })).status, 404);
  });

  test("um usuário não acessa as listas de outro", async () => {
    const { dados } = await chamar("POST", "/listas", { token, corpo: { nome: "particular" } });
    assert.equal((await chamar("GET", "/listas", { token: outroToken })).dados.length, 0);
    assert.equal((await chamar("GET", `/listas/${dados.id}`, { token: outroToken })).status, 404);
    assert.equal((await chamar("DELETE", `/listas/${dados.id}`, { token: outroToken })).status, 404);
    assert.equal((await chamar("POST", `/listas/${dados.id}/itens`, { token: outroToken, corpo: { nome: "x" } })).status, 404);
    assert.equal((await chamar("GET", `/listas/${dados.id}`, { token })).status, 200);
  });

  test("lista de lembretes guarda o texto como foi colado", async () => {
    const criada = await chamar("POST", "/listas", { token, corpo: { nome: "consultas", formato: "lembretes" } });
    assert.equal(criada.status, 201);
    assert.equal(criada.dados.formato, "lembretes");
    const id = criada.dados.id;

    const colado = "Olá, João!\r\n\r\n\r\n\r\n📅 Data: 24/11 às 16:00   \r\n🩺 Especialidade: Urologia\n";
    const r = await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: colado } });
    assert.equal(r.status, 200);
    assert.equal(r.dados.itens[0].nome, "Olá, João!\n\n📅 Data: 24/11 às 16:00\n🩺 Especialidade: Urologia");

    assert.equal((await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: colado } })).status, 409);
    assert.equal((await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: "x".repeat(3001) } })).status, 400);
    assert.equal((await chamar("POST", `/listas/${id}/itens`, { token, corpo: { nome: "x".repeat(3000) } })).status, 200);

    // Listas comuns continuam como antes (e listas sem o campo são "itens").
    const comum = await chamar("POST", "/listas", { token, corpo: { nome: "comum" } });
    assert.equal(comum.dados.formato, "itens");
    assert.equal((await chamar("POST", "/listas", { token, corpo: { nome: "x", formato: "outro" } })).status, 400);
    const item = await chamar("POST", `/listas/${comum.dados.id}/itens`, { token, corpo: { nome: "a\nb" } });
    assert.equal(item.dados.itens[0].nome, "A B");

    await chamar("DELETE", `/listas/${id}`, { token });
    await chamar("DELETE", `/listas/${comum.dados.id}`, { token });
  });

  test("valida nomes de lista e item", async () => {
    assert.equal((await chamar("POST", "/listas", { token, corpo: { nome: "   " } })).status, 400);
    assert.equal((await chamar("POST", "/listas", { token, corpo: { nome: "x".repeat(61) } })).status, 400);
    assert.equal((await chamar("POST", "/listas", { token, corpo: {} })).status, 400);
  });
});

describe("sincronização (modo offline)", () => {
  let token;
  let op = 0;
  const nova = (dados) => ({ id: `op${++op}`, base: null, ...dados });
  const sincronizar = (operacoes, t = token) => chamar("POST", "/listas/sincronizar", { token: t, corpo: { operacoes } });

  before(async () => {
    token = tokenDe("OFFLINE");
  });

  test("exige login e uma lista de operações", async () => {
    assert.equal((await chamar("POST", "/listas/sincronizar", { corpo: { operacoes: [] } })).status, 401);
    assert.equal((await sincronizar([])).status, 400);
    assert.equal((await chamar("POST", "/listas/sincronizar", { token, corpo: { operacoes: "x" } })).status, 400);
  });

  test("cria lista e itens com ids do aparelho e é idempotente ao reenviar", async () => {
    const ops = [
      nova({ tipo: "criarLista", listaId: "listaOffline1", nome: " feira " }),
      nova({ tipo: "adicionarItem", listaId: "listaOffline1", itemId: "item1", nome: "banana" }),
      nova({ tipo: "adicionarItem", listaId: "listaOffline1", itemId: "item2", nome: "maçã" }),
      nova({ tipo: "marcarItem", listaId: "listaOffline1", itemId: "item1", marcado: true }),
      nova({ tipo: "removerItem", listaId: "listaOffline1", itemId: "item2" }),
    ];
    let r = await sincronizar(ops);
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.conflitos, []);
    assert.deepEqual(r.dados.ignoradas, []);
    assert.equal(r.dados.listas.length, 1);
    assert.equal(r.dados.listas[0].nome, "FEIRA");
    assert.deepEqual(r.dados.listas[0].itens, [{ id: "item1", nome: "BANANA", marcado: true }]);

    // A resposta se perdeu e o aparelho reenvia tudo: nada duplica.
    r = await sincronizar(ops);
    assert.deepEqual(r.dados.listas[0].itens, [{ id: "item1", nome: "BANANA", marcado: true }]);
    assert.equal((await chamar("GET", "/listas", { token })).dados.length, 1);
  });

  test("detecta alteração feita em outro aparelho e aplica as alterações mesmo assim", async () => {
    const lista = (await chamar("GET", "/listas/listaOffline1", { token })).dados;
    const base = lista.atualizadoEm;

    // Outro aparelho adiciona um item depois que este ficou offline.
    await chamar("POST", "/listas/listaOffline1/itens", { token, corpo: { nome: "pão" } });

    const r = await sincronizar([
      nova({ tipo: "adicionarItem", listaId: "listaOffline1", itemId: "item3", nome: "leite", base }),
      nova({ tipo: "marcarItem", listaId: "listaOffline1", itemId: "item1", marcado: false, base }),
    ]);
    assert.deepEqual(r.dados.conflitos, ["listaOffline1"]);
    assert.deepEqual(r.dados.listas[0].itens.map((i) => [i.nome, i.marcado]), [
      ["BANANA", false],
      ["PÃO", false],
      ["LEITE", false],
    ]);
    assert.ok(Date.parse(r.dados.listas[0].atualizadoEm) > Date.parse(base));

    // Com a base atualizada, não há conflito.
    const semConflito = await sincronizar([
      nova({ tipo: "marcarItem", listaId: "listaOffline1", itemId: "item3", marcado: true, base: r.dados.listas[0].atualizadoEm }),
    ]);
    assert.deepEqual(semConflito.dados.conflitos, []);
  });

  test("pula operações impossíveis sem travar as outras", async () => {
    const r = await sincronizar([
      nova({ tipo: "adicionarItem", listaId: "listaOffline1", itemId: "item9", nome: "banana" }), // nome repetido
      nova({ tipo: "marcarItem", listaId: "listaOffline1", itemId: "naoExiste", marcado: true }),
      nova({ tipo: "adicionarItem", listaId: "listaOffline1", itemId: "item4", nome: "café" }),
      nova({ tipo: "adicionarItem", listaId: "listaApagada", itemId: "item5", nome: "x", base: new Date().toISOString() }),
      { id: "ruim", tipo: "apagarTudo", listaId: "listaOffline1" },
      nova({ tipo: "adicionarItem", listaId: "../outro-usuario", itemId: "i", nome: "x" }),
    ]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.dados.ignoradas.map((i) => i.id).sort(), ["op10", "op12", "op13", "op9", "ruim"].sort());
    assert.ok(r.dados.listas[0].itens.some((i) => i.nome === "CAFÉ"));
    assert.ok(r.dados.excluidas.includes("listaApagada"));
    assert.ok(r.dados.conflitos.includes("listaApagada"));
  });

  test("exclui lista; criar e excluir offline não grava nada", async () => {
    let r = await sincronizar([
      nova({ tipo: "criarLista", listaId: "temporaria", nome: "rascunho" }),
      nova({ tipo: "excluirLista", listaId: "temporaria" }),
      nova({ tipo: "excluirLista", listaId: "listaOffline1" }),
    ]);
    assert.deepEqual(r.dados.excluidas.sort(), ["listaOffline1", "temporaria"]);
    assert.equal((await chamar("GET", "/listas", { token })).dados.length, 0);
  });

  test("cria lista de lembretes offline com texto de várias linhas", async () => {
    const texto = "Consulta 24/11 às 16:00\nDr(a) Marcos";
    const r = await sincronizar([
      nova({ tipo: "criarLista", listaId: "lembretesOffline", nome: "lembretes", formato: "lembretes" }),
      nova({ tipo: "adicionarItem", listaId: "lembretesOffline", itemId: "lem1", nome: texto }),
    ]);
    assert.equal(r.status, 200);
    assert.equal(r.dados.listas[0].formato, "lembretes");
    assert.equal(r.dados.listas[0].itens[0].nome, texto);
    const ruim = await sincronizar([nova({ tipo: "criarLista", listaId: "formatoRuim", nome: "x", formato: "x" })]);
    assert.equal(ruim.dados.ignoradas.length, 1);
  });

  test("um usuário não sincroniza nas listas de outro", async () => {
    const dono = tokenDe("JOAO EMANOEL");
    const { dados } = await chamar("POST", "/listas", { token: dono, corpo: { nome: "alheia" } });
    const r = await sincronizar([nova({ tipo: "adicionarItem", listaId: dados.id, itemId: "intruso", nome: "x" })]);
    assert.deepEqual(r.dados.listas, []);
    assert.equal((await chamar("GET", `/listas/${dados.id}`, { token: dono })).dados.itens.length, 0);
  });
});

describe("cabeçalhos", () => {
  test("CORS só libera as origens configuradas; respostas não vão para cache", async () => {
    const liberada = await fetch(base + "/", { headers: { Origin: "http://localhost:5173" } });
    assert.equal(liberada.headers.get("access-control-allow-origin"), "http://localhost:5173");
    const bloqueada = await fetch(base + "/", { headers: { Origin: "https://site-malicioso.example" } });
    assert.equal(bloqueada.headers.get("access-control-allow-origin"), null);
    assert.equal(liberada.headers.get("cache-control"), "no-store");
    assert.equal(liberada.headers.get("x-powered-by"), null);
  });
});
