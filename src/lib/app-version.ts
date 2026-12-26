/** A versão do sistema, gravada no build: a mesma no servidor e na página que ele mandou. */
export const APP_VERSION = process.env.APP_VERSION;

/** Onde a API diz, em cada resposta, que versão está no ar. */
export const VERSION_HEADER = "x-app-version";
