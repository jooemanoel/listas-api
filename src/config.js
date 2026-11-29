// Lê e valida as variáveis de ambiente uma única vez.
// Falhar cedo (na inicialização) é melhor do que descobrir no primeiro acesso.
import { lerChavePublica } from "./autenticacao.js";

export function lerConfig({ permitirSemChave = false } = {}) {
  const chavePublica = lerChavePublica();
  if (!chavePublica) {
    if (!permitirSemChave) {
      throw new Error("CONTAS_CHAVE_PUBLICA ausente: copie a chave pública da contas-api (GET /chave-publica)");
    }
    console.warn("aviso: CONTAS_CHAVE_PUBLICA não definida; ninguém consegue entrar (rode a contas-api com --memoria e copie a chave que ela mostra)");
  }

  // Só para os tokens antigos, emitidos por esta API antes da conta única (ver autenticacao.js).
  const segredo = (process.env.JWT_SECRET ?? "").length >= 32 ? process.env.JWT_SECRET : null;

  const origens = (process.env.CORS_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);

  return { chavePublica, segredo, origens };
}
