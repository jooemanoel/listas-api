// Login pela conta única (contas-api).
//
// Esta API não emite tokens nem guarda senhas: confere, com a chave PÚBLICA da
// contas-api, se o token foi assinado por ela e se vale para o app "listas". Com a chave
// pública ninguém consegue criar um token, então ela não é segredo.
//
// Transição: os tokens HS256 emitidos por esta API antes da conta única (emissor
// "listas-api", validade de 30 dias, sem renovação) continuam valendo até vencer. Depois de
// 2026-12-29 nenhum deles vale mais, e o JWT_SECRET pode ser apagado junto com este trecho.
import jwt from "jsonwebtoken";
import { ErroHttp } from "./validacao.js";

const EMISSOR = "contas-api";
const APP = "listas";
const EMISSOR_ANTIGO = "listas-api";

/** Na Vercel e no .env as quebras de linha da chave chegam como "\n" literal. */
export function lerChavePublica(valor = process.env.CONTAS_CHAVE_PUBLICA) {
  return valor ? valor.replace(/\\n/g, "\n").trim() : null;
}

/** Os dados do token, ou null se ele não vale. O algoritmo é fixado em cada caso. */
function conferirToken(token, { chavePublica, segredo }) {
  if (chavePublica) {
    try {
      // Impede "alg: none" e tokens HS256 assinados com a chave pública.
      return jwt.verify(token, chavePublica, { algorithms: ["ES256"], issuer: EMISSOR, audience: APP });
    } catch {}
  }
  if (segredo) {
    try {
      return jwt.verify(token, segredo, { algorithms: ["HS256"], issuer: EMISSOR_ANTIGO });
    } catch {}
  }
  return null;
}

/** Middleware: exige "Authorization: Bearer <token>" e coloca a conta em req.usuario. */
export function exigirLogin(config) {
  return (req, res, next) => {
    const [tipo, token] = (req.get("authorization") ?? "").split(" ");
    if (tipo !== "Bearer" || !token) {
      return next(new ErroHttp(401, "Faça login para continuar"));
    }
    const dados = conferirToken(token, config);
    if (!dados?.sub) return next(new ErroHttp(401, "Sessão expirada. Faça login novamente"));
    req.usuario = { id: dados.sub, nome: dados.nome };
    next();
  };
}
