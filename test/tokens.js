// Tokens para os testes: um par de chaves só deles faz o papel da contas-api.
import { generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
export const chavePrivada = privateKey.export({ type: "pkcs8", format: "pem" });
export const segredoAntigo = "s".repeat(40);

export const configDeTeste = (extra = {}) => ({
  chavePublica: publicKey.export({ type: "spki", format: "pem" }),
  segredo: segredoAntigo,
  origens: ["http://localhost:5173"],
  ...extra,
});

/** Token como o da contas-api, para o nome já normalizado. */
export const tokenDe = (nome, opcoes = {}) =>
  jwt.sign({ nome }, chavePrivada, {
    algorithm: "ES256",
    subject: nome,
    issuer: "contas-api",
    audience: ["listas", "fatura", "questoes"],
    expiresIn: "1h",
    ...opcoes,
  });

/** Token antigo, emitido por esta API antes da conta única. */
export const tokenAntigoDe = (nome, opcoes = {}) =>
  jwt.sign({ nome }, segredoAntigo, { algorithm: "HS256", subject: nome, issuer: "listas-api", expiresIn: "1h", ...opcoes });
