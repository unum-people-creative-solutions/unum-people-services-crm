import axios, { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { estaNaDemo } from "./caminho";
import { responderRota } from "./rotas";

export const CODIGO_SEM_ROTA = "ERR_DEMO_SEM_ROTA";

function lerCorpo(dados: unknown): unknown {
  if (typeof dados !== "string" || dados === "") return dados;
  try {
    return JSON.parse(dados);
  } catch {
    return undefined;
  }
}

// Responde a chamada pelo módulo local. Rota sem resposta local é erro, nunca rede.
export async function responderPelaDemo(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const metodo = (config.method ?? "get").toLowerCase();
  const url = new URL(config.url ?? "/", "http://demo.local");
  const resposta = responderRota(metodo, url.pathname, url.searchParams, lerCorpo(config.data));

  if (!resposta) {
    throw new AxiosError(
      `A demonstração não responde a ${metodo.toUpperCase()} ${url.pathname}`,
      CODIGO_SEM_ROTA,
      config,
    );
  }

  const axiosResposta: AxiosResponse = {
    data: resposta.data,
    status: resposta.status,
    statusText: resposta.status < 400 ? "OK" : "Error",
    headers: {},
    config,
    request: {},
  };
  if (resposta.status >= 200 && resposta.status < 300) return axiosResposta;
  throw new AxiosError(
    `Request failed with status code ${resposta.status}`,
    resposta.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
    config,
    null,
    axiosResposta,
  );
}

// Porta 1: o destino é escolhido a cada chamada pelo endereço da página. Sob /demo responde o
// módulo local; fora dele, o adaptador padrão do axios (rede).
export function adaptadorDaInstancia(): AxiosAdapter {
  return (config) => {
    if (typeof window !== "undefined" && estaNaDemo(window.location.pathname)) {
      return responderPelaDemo(config);
    }
    return axios.getAdapter(axios.defaults.adapter)(config);
  };
}
