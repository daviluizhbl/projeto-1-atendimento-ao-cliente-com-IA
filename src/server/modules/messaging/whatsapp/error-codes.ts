import type { DeliveryProblem } from "../provider";

// https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes
// Só estão aqui os códigos em que insistir não adianta. O resto, inclusive o que a Meta criar
// depois, é tratado como passageiro: limite de envio, instabilidade ou problema na conta.

const UNREACHABLE = new Set([
  130403, // o negócio bloqueou esta pessoa no WhatsApp
  131021, // o número é o do próprio negócio
  131026, // não há WhatsApp neste número, ou a pessoa não aceitou os termos novos, ou não atualizou
]);

const REFUSED = new Set([
  100, // parâmetro inválido
  130472, // a pessoa está em um experimento da Meta que segura modelos de marketing
  131008, // falta um parâmetro
  131009, // valor de parâmetro inválido
  131030, // conta de teste, e o número não está na lista dela
  131047, // passaram 24 horas da última mensagem do cliente: só modelo
  131049, // a Meta limitou o que esta pessoa recebe de marketing
  131050, // a pessoa bloqueou marketing deste negócio
  131051, // tipo de mensagem não suportado
  131062, // código de acesso só vai para telefone, não para o ID da pessoa
  132000, // número de variáveis diferente do modelo
  132001, // modelo não existe ou não foi aprovado
  132005, // texto do modelo ficou longo demais
  132007, // conteúdo contra a política
  132012, // formato de variável errado
  132015, // modelo pausado por baixa qualidade
  132016, // modelo desativado
  135000, // erro genérico no modelo
]);

export function problemOf(code = 0): DeliveryProblem {
  if (UNREACHABLE.has(code)) return "unreachable";
  return REFUSED.has(code) ? "refused" : "temporary";
}

/** Como o código fica no banco e no log. A mensagem da Meta não vai: pode citar o telefone. */
export const nameOf = (code?: number): string => `meta_${code ?? "unknown"}`;
