import { vi } from 'vitest';

// Apoio dos testes da jornada da demo (plano crm-demonstracao-jornada): a rede, o sendBeacon e o
// GPC são falsos, e o que a demo mandou fica guardado para o teste ler.

export const BASE = 'https://api.teste';
// UUID v4 minúsculos: terceiro grupo começa em 4, quarto em 8, 9, a ou b.
export const V = '3f2b8c1e-9d4a-4b7e-8a1c-5d6e7f8091a2';
export const S = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const OUTRO_V = 'b1a2c3d4-e5f6-4a8b-9c0d-1e2f3a4b5c6d';
export const OUTRA_S = 'd290f1ee-6c54-4b01-90e6-d701748f0851';
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const CHAVE_VISITANTE = 'unum_visitante:v1';
export const CHAVE_VISITA = 'unum_visita';
export const DIA = 24 * 60 * 60 * 1000;

export type ModoDaFlag = 'ligada' | 'desligada' | 'ausente' | '500' | 'rejeita' | 'naoJson' | 'pendente';
export type ModoDoEnvio = 'ok' | '500' | 'rejeita';
export type ModoDoBeacon = 'ok' | 'false' | 'lanca' | 'ausente';

export type Envio = { canal: 'beacon' | 'fetch'; url: string; tipo: string; texto: Promise<string> };

export type Lote = {
  v: number;
  visitante: string;
  visita: string;
  aparelho: string;
  origem: string;
  eventos: Array<{ nome: string; caminho: string; em: number }>;
};

export type Rede = {
  fetch: ReturnType<typeof vi.fn>;
  beacon: ReturnType<typeof vi.fn>;
  envios: Envio[];
  pedidosDeFlag: Array<{ url: string; init: RequestInit | undefined }>;
  // Toda URL pedida desde a instalação, de qualquer canal: `limpar` não a apaga.
  historicoDeUrls: string[];
  // Pedidos que o teste pode olhar por inteiro, de qualquer um dos dois canais.
  todosOsPedidos: Array<{ url: string; init: RequestInit | undefined }>;
  responderFlag: (ligada: boolean) => void;
  lotes: () => Promise<Lote[]>;
  eventos: () => Promise<Array<{ nome: string; caminho: string; em: number }>>;
  nomes: () => Promise<string[]>;
  limpar: () => void;
};

type Opcoes = { flag?: ModoDaFlag; envio?: ModoDoEnvio; beacon?: ModoDoBeacon; base?: string | null };

const corpoDaFlag = (ligada: boolean) => JSON.stringify({ flags: { 'jornada-do-visitante': ligada } });

// Instala fetch, sendBeacon e a base da API. Desfaz com `desinstalarRede()`.
export function instalarRede(opcoes: Opcoes = {}): Rede {
  const { flag = 'ligada', envio = 'ok', beacon: modoDoBeacon = 'ok', base = BASE } = opcoes;
  if (base === null) vi.stubEnv('NEXT_PUBLIC_API_GATEWAY_URL', '');
  else vi.stubEnv('NEXT_PUBLIC_API_GATEWAY_URL', base);

  const envios: Envio[] = [];
  const pedidosDeFlag: Rede['pedidosDeFlag'] = [];
  const historicoDeUrls: string[] = [];
  const todosOsPedidos: Rede['todosOsPedidos'] = [];
  let liberarFlag: (ligada: boolean) => void = () => {};

  const fetchFalso = vi.fn(async (entrada: unknown, init?: RequestInit) => {
    const url = String(entrada);
    historicoDeUrls.push(url);
    todosOsPedidos.push({ url, init });
    if (url.endsWith('/public/flags')) {
      pedidosDeFlag.push({ url, init });
      if (flag === 'rejeita') throw new TypeError('Failed to fetch');
      if (flag === '500') return new Response('{}', { status: 500 });
      if (flag === 'naoJson') return new Response('<html>erro</html>', { status: 200 });
      if (flag === 'ausente') return new Response(JSON.stringify({ flags: {} }), { status: 200 });
      if (flag === 'pendente') {
        const ligada = await new Promise<boolean>((resolver) => {
          liberarFlag = resolver;
        });
        return new Response(corpoDaFlag(ligada), { status: 200 });
      }
      return new Response(corpoDaFlag(flag === 'ligada'), { status: 200 });
    }
    if (url.endsWith('/public/jornada')) {
      const cabecalhos = new Headers(init?.headers);
      envios.push({ canal: 'fetch', url, tipo: cabecalhos.get('Content-Type') ?? '', texto: Promise.resolve(String(init?.body ?? '')) });
      if (envio === 'rejeita') throw new TypeError('Failed to fetch');
      return new Response(null, { status: envio === '500' ? 500 : 204 });
    }
    return new Response('{}', { status: 200 });
  });
  vi.stubGlobal('fetch', fetchFalso);

  const beaconFalso = vi.fn((url: string, dados: Blob) => {
    historicoDeUrls.push(url);
    todosOsPedidos.push({ url, init: { method: 'POST', body: dados } });
    envios.push({ canal: 'beacon', url, tipo: dados.type, texto: dados.text() });
    if (modoDoBeacon === 'lanca') throw new Error('sendBeacon quebrou');
    return modoDoBeacon !== 'false';
  });
  if (modoDoBeacon === 'ausente') {
    Reflect.deleteProperty(navigator, 'sendBeacon');
  } else {
    Object.defineProperty(navigator, 'sendBeacon', { value: beaconFalso, configurable: true, writable: true });
  }

  const lotes = async () => (await Promise.all(envios.map((e) => e.texto))).map((texto) => JSON.parse(texto) as Lote);
  const eventos = async () => (await lotes()).flatMap((lote) => lote.eventos);
  return {
    fetch: fetchFalso,
    beacon: beaconFalso,
    envios,
    pedidosDeFlag,
    historicoDeUrls,
    todosOsPedidos,
    responderFlag: (ligada) => liberarFlag(ligada),
    lotes,
    eventos,
    nomes: async () => (await eventos()).map((evento) => evento.nome),
    limpar: () => {
      envios.length = 0;
      todosOsPedidos.length = 0;
      fetchFalso.mockClear();
      beaconFalso.mockClear();
    },
  };
}

export function desinstalarRede() {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'sendBeacon');
  Reflect.deleteProperty(navigator, 'globalPrivacyControl');
}

export function definirGpc(valor: unknown) {
  Object.defineProperty(navigator, 'globalPrivacyControl', { value: valor, configurable: true, writable: true });
}

export function definirVisibilidade(estado: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { value: estado, configurable: true });
}

export function esconderPagina() {
  definirVisibilidade('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
}

export function sairDaPagina() {
  window.dispatchEvent(new Event('pagehide'));
}

export function chavesDeJornada(): string[] {
  const achadas: string[] = [];
  if (window.localStorage.getItem(CHAVE_VISITANTE) !== null) achadas.push(CHAVE_VISITANTE);
  if (window.sessionStorage.getItem(CHAVE_VISITA) !== null) achadas.push(CHAVE_VISITA);
  return achadas;
}
