// O login e o cadastro passaram para a conta única (contas-api), a mesma do Questões.
// Estas rotas ficam só para responder às versões antigas do app com um aviso claro.
import { Router } from "express";
import { exigirLogin } from "../autenticacao.js";
import { ErroHttp } from "../validacao.js";

export function rotasAuth({ config }) {
  const router = Router();

  const atualize = () => {
    throw new ErroHttp(410, "Atualize o app: o login agora é pela conta única (a mesma senha de antes)");
  };
  router.post("/cadastro", atualize);
  router.post("/login", atualize);

  // Confere se o token salvo no aparelho ainda vale.
  router.get("/eu", exigirLogin(config), (req, res) => {
    res.json({ usuario: req.usuario });
  });

  return router;
}
