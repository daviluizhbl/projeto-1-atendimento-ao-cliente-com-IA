import { exitIfEnvIsInvalid } from "@/server/platform/config/env";

// Vai na imagem de produção. deploy/update.sh o roda com as variáveis novas antes de tirar do ar a
// versão antiga: um erro de digitação no .env não derruba o site.
exitIfEnvIsInvalid();
