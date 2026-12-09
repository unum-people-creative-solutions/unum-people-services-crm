import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import DemoLayout from '@/app/demo/layout';
import { useAuthStore } from '@/store/authStore';
import { emitir, reiniciarJornadaParaTeste } from '@/demo/jornada';
import {
  BASE,
  CHAVE_VISITA,
  CHAVE_VISITANTE,
  DIA,
  OUTRA_S,
  OUTRO_V,
  S,
  UUID_V4,
  V,
  definirGpc,
  definirVisibilidade,
  desinstalarRede,
  esconderPagina,
  instalarRede,
  sairDaPagina,
  type Rede,
} from '@/test/jornadaDaDemo';

// plano crm-demonstracao-jornada, S1: as regras da jornada da demo (identidade, flag, GPC, lote e
// fila), com o DemoLayout real montado sob /demo. Nada aqui moca @/services/api.

const nav = vi.hoisted(() => ({ pathname: '/demo', params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));
vi.mock('@/lib/pkce', () => ({ redirectToHostedUI: vi.fn(async () => {}), logoutFromHostedUI: vi.fn() }));

const AGORA = new Date('2026-12-09T12:00:00-03:00');
let rede: Rede;

function montar(busca = '', estrito = false) {
  nav.pathname = '/demo';
  window.history.pushState({}, '', `/demo${busca}`);
  const conteudo = (
    <AuthGuard>
      <DemoLayout>
        <p>conteúdo da demo</p>
      </DemoLayout>
    </AuthGuard>
  );
  return render(estrito ? <StrictMode>{conteudo}</StrictMode> : conteudo);
}

// Abre a demo e espera o primeiro lote, o que sai quando a flag responde.
async function abrirDemo(busca = '', estrito = false) {
  const tela = montar(busca, estrito);
  await screen.findByText('conteúdo da demo');
  await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
  return tela;
}

const guardado = (chave: string) => window.localStorage.getItem(chave);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  reiniciarJornadaParaTeste();
  definirVisibilidade('visible');
  useAuthStore.setState({ session: null, isAuthenticated: false });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  rede = instalarRede();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  desinstalarRede();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('jornada da demo: identidade e link', () => {
  it('[C1] os ids do link entram nas chaves da vitrine', async () => {
    await abrirDemo(`?visitante=${V}&visita=${S}`);
    expect(JSON.parse(guardado(CHAVE_VISITANTE) as string)).toEqual({ id: V, criado_em: Date.now() });
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBe(S);
  });

  it('[C1] os ids do link trocam outro par que já estava gravado', async () => {
    window.localStorage.setItem(CHAVE_VISITANTE, JSON.stringify({ id: OUTRO_V, criado_em: Date.now() - 3 * DIA }));
    window.sessionStorage.setItem(CHAVE_VISITA, OUTRA_S);
    await abrirDemo(`?visitante=${V}&visita=${S}`);
    expect(JSON.parse(guardado(CHAVE_VISITANTE) as string)).toEqual({ id: V, criado_em: Date.now() });
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBe(S);
  });

  it('[C2] o primeiro lote tem crm_demo_aberta no caminho /demo e os ids do link', async () => {
    await abrirDemo(`?visitante=${V}&visita=${S}`);
    const [primeiro] = await rede.lotes();
    expect(primeiro.visitante).toBe(V);
    expect(primeiro.visita).toBe(S);
    expect(primeiro.eventos.filter((e) => e.nome === 'crm_demo_aberta')).toEqual([{ nome: 'crm_demo_aberta', caminho: '/demo', em: Date.now() }]);
  });

  it('[C3] o endereço vira /demo sem parâmetros e não empilha no histórico', async () => {
    const antes = window.history.length;
    await abrirDemo(`?visitante=${V}&visita=${S}`);
    // `montar` empilha o endereço de partida uma vez; o que a demo faz depois não soma nada.
    expect(window.history.length).toBe(antes + 1);
    expect(window.location.pathname).toBe('/demo');
    expect(window.location.search).toBe('');
  });

  it('[C4] sem ids e sem chaves a demo cria visitante e visita no formato da vitrine', async () => {
    await abrirDemo();
    const visitante = JSON.parse(guardado(CHAVE_VISITANTE) as string);
    expect(Object.keys(visitante).sort()).toEqual(['criado_em', 'id']);
    expect(visitante.criado_em).toBe(Date.now());
    const visita = window.sessionStorage.getItem(CHAVE_VISITA) as string;
    expect(visitante.id).toMatch(UUID_V4);
    expect(visita).toMatch(UUID_V4);
    expect(visitante.id).not.toBe(visita);
    const [lote] = await rede.lotes();
    expect([lote.visitante, lote.visita]).toEqual([visitante.id, visita]);
  });

  it('[C5] com as chaves válidas a demo usa o mesmo visitante e a mesma visita e não renova o prazo', async () => {
    const bruto = JSON.stringify({ id: OUTRO_V, criado_em: Date.now() - 10 * DIA });
    window.localStorage.setItem(CHAVE_VISITANTE, bruto);
    window.sessionStorage.setItem(CHAVE_VISITA, OUTRA_S);
    await abrirDemo();
    const [lote] = await rede.lotes();
    expect([lote.visitante, lote.visita]).toEqual([OUTRO_V, OUTRA_S]);
    expect(guardado(CHAVE_VISITANTE)).toBe(bruto);
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBe(OUTRA_S);
  });

  const UUID_V1 = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
  const VARIANTE_C = '3f2b8c1e-9d4a-4b7e-cc1c-5d6e7f8091a2';
  it.each([
    ['visitante=abc', `?visitante=abc&visita=${S}`],
    ['visitante em maiúsculas', `?visitante=${V.toUpperCase()}&visita=${S}`],
    ['visitante UUID v1', `?visitante=${UUID_V1}&visita=${S}`],
    ['visitante com variante c', `?visitante=${VARIANTE_C}&visita=${S}`],
    ['visita=abc sozinha', '?visita=abc'],
    ['visitante válido com visita=abc', `?visitante=${V}&visita=abc`],
    ['só visitante, sem visita', `?visitante=${V}`],
    ['visitante= vazio', `?visitante=&visita=${S}`],
  ])('[C6] link com %s é ignorado e a demo usa as chaves existentes', async (_nome, busca) => {
    const bruto = JSON.stringify({ id: OUTRO_V, criado_em: Date.now() - DIA });
    window.localStorage.setItem(CHAVE_VISITANTE, bruto);
    window.sessionStorage.setItem(CHAVE_VISITA, OUTRA_S);
    await abrirDemo(busca);
    const lotes = await rede.lotes();
    expect([lotes[0].visitante, lotes[0].visita]).toEqual([OUTRO_V, OUTRA_S]);
    expect(guardado(CHAVE_VISITANTE)).toBe(bruto);
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBe(OUTRA_S);
    const tudo = JSON.stringify(lotes);
    for (const valor of [V, S, V.toUpperCase(), UUID_V1, VARIANTE_C]) expect(tudo).not.toContain(valor);
  });

  it('[C6] link inválido sem chaves gravadas: a demo cria ids novos que não vêm do link', async () => {
    await abrirDemo(`?visitante=${V.toUpperCase()}&visita=${S}`);
    const visitante = JSON.parse(guardado(CHAVE_VISITANTE) as string).id;
    expect(visitante).toMatch(UUID_V4);
    expect(visitante).not.toBe(V);
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).not.toBe(S);
  });

  it.each([
    ['criado_em há 89 dias, mantém', { id: OUTRO_V, criado_em: -89 * DIA }, 'mantido'],
    ['criado_em há 90 dias exatos, novo', { id: OUTRO_V, criado_em: -90 * DIA }, 'novo'],
    ['criado_em no futuro, novo', { id: OUTRO_V, criado_em: 1000 }, 'novo'],
    ['JSON ilegível, novo', '{nao-e-json', 'novo'],
    ['id que não é UUID v4, novo', { id: 'abc', criado_em: -DIA }, 'novo'],
    ['criado_em não numérico, novo', { id: OUTRO_V, criado_em: 'ontem' }, 'novo'],
  ])('[C7] visitante gravado com %s', async (_nome, gravado, esperado) => {
    const bruto =
      typeof gravado === 'string'
        ? gravado
        : JSON.stringify({ ...gravado, criado_em: typeof gravado.criado_em === 'number' ? Date.now() + gravado.criado_em : gravado.criado_em });
    window.localStorage.setItem(CHAVE_VISITANTE, bruto);
    window.sessionStorage.setItem(CHAVE_VISITA, OUTRA_S);
    await abrirDemo();
    const [lote] = await rede.lotes();
    if (esperado === 'mantido') expect(lote.visitante).toBe(OUTRO_V);
    else {
      expect(lote.visitante).toMatch(UUID_V4);
      expect(lote.visitante).not.toBe(OUTRO_V);
      expect(JSON.parse(guardado(CHAVE_VISITANTE) as string)).toEqual({ id: lote.visitante, criado_em: Date.now() });
    }
  });

  it('[C7] unum_visita = abc vira uma visita nova e o visitante fica o mesmo', async () => {
    window.localStorage.setItem(CHAVE_VISITANTE, JSON.stringify({ id: OUTRO_V, criado_em: Date.now() - DIA }));
    window.sessionStorage.setItem(CHAVE_VISITA, 'abc');
    await abrirDemo();
    const [lote] = await rede.lotes();
    expect(lote.visitante).toBe(OUTRO_V);
    expect(lote.visita).toMatch(UUID_V4);
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBe(lote.visita);
  });
});

describe('jornada da demo: GPC, flag e rotas', () => {
  it.each([
    ['false', false],
    ['ausente', undefined],
    ['o texto "true"', 'true'],
  ])('[C10] globalPrivacyControl %s não desliga a jornada', async (_nome, valor) => {
    if (valor !== undefined) definirGpc(valor);
    await abrirDemo();
    expect(await rede.nomes()).toContain('crm_demo_aberta');
  });

  it.each([BASE, `${BASE}//`])('[C11] com a base %s a flag e o lote saem sem barra dupla', async (base) => {
    desinstalarRede();
    rede = instalarRede({ base });
    await abrirDemo();
    expect(rede.pedidosDeFlag).toHaveLength(1);
    const [flag] = rede.pedidosDeFlag;
    expect(flag.url).toBe(`${BASE}/public/flags`);
    expect(flag.init?.method).toBe('POST');
    expect(new Headers(flag.init?.headers).get('Content-Type')).toBe('application/json');
    expect(flag.init?.body).toBe('{}');
    expect(rede.envios.map((envio) => envio.url)).toEqual([`${BASE}/public/jornada`]);
  });

  it('[C12] abrir /demo sem ids emite um crm_demo_aberta só por carga', async () => {
    await abrirDemo();
    esconderPagina();
    sairDaPagina();
    const abertas = (await rede.eventos()).filter((e) => e.nome === 'crm_demo_aberta');
    expect(abertas).toEqual([{ nome: 'crm_demo_aberta', caminho: '/demo', em: Date.now() }]);
  });
});

describe('jornada da demo: o lote', () => {
  it('[C27] o lote tem só as chaves do contrato e cada evento só nome, caminho e em', async () => {
    await abrirDemo();
    const aberta = Date.now();
    vi.setSystemTime(aberta + 5000);
    act(() => emitir('crm_demo_lead_criado'));
    vi.setSystemTime(aberta + 9000);
    act(() => emitir('crm_demo_card_movido'));
    esconderPagina();
    const lotes = await rede.lotes();
    expect(lotes).toHaveLength(2);
    for (const lote of lotes) {
      expect(Object.keys(lote).sort()).toEqual(['aparelho', 'eventos', 'origem', 'v', 'visita', 'visitante']);
      expect(lote.v).toBe(1);
      expect(lote.origem).toBe('direto');
      for (const evento of lote.eventos) expect(Object.keys(evento).sort()).toEqual(['caminho', 'em', 'nome']);
    }
    expect(lotes[1].eventos).toEqual([
      { nome: 'crm_demo_lead_criado', caminho: '/demo', em: aberta + 5000 },
      { nome: 'crm_demo_card_movido', caminho: '/demo', em: aberta + 9000 },
    ]);
  });

  it.each([
    ['celular quando o matchMedia casa', { matches: true }, 'celular'],
    ['computador quando o matchMedia não casa', { matches: false }, 'computador'],
    ['computador quando não há matchMedia', null, 'computador'],
  ])('[C28] aparelho: %s', async (_nome, resposta, esperado) => {
    const matchMedia = vi.fn(() => resposta);
    if (resposta) Object.defineProperty(window, 'matchMedia', { value: matchMedia, configurable: true, writable: true });
    await abrirDemo();
    const [lote] = await rede.lotes();
    expect(lote.aparelho).toBe(esperado);
    if (resposta) expect(matchMedia).toHaveBeenCalledWith('(max-width: 63.99em)');
  });

  it.each([
    [20, [20]],
    [21, [20, 1]],
    [45, [20, 20, 5]],
  ])('[C29] %i eventos saem em lotes de %j, na ordem', async (total, tamanhos) => {
    await abrirDemo();
    rede.limpar();
    const nomes = ['crm_demo_lead_criado', 'crm_demo_card_movido', 'crm_demo_ficha_aberta'] as const;
    const emitidos: Array<{ nome: string; em: number }> = [];
    for (let i = 0; i < total; i++) {
      vi.setSystemTime(AGORA.getTime() + (i + 1) * 1000);
      const nome = nomes[i % nomes.length];
      act(() => emitir(nome));
      emitidos.push({ nome, em: Date.now() });
    }
    sairDaPagina();
    const lotes = await rede.lotes();
    expect(lotes.map((lote) => lote.eventos.length)).toEqual(tamanhos);
    expect(lotes.flatMap((lote) => lote.eventos).map(({ nome, em }) => ({ nome, em }))).toEqual(emitidos);
  });
});

describe('jornada da demo: sendBeacon', () => {
  const corpoDoBeacon = async () => {
    const [url, blob] = rede.beacon.mock.calls[0] as [string, Blob];
    return { url, blob, lote: JSON.parse(await blob.text()) };
  };

  it('[C31] visibilitychange para hidden com eventos na fila chama sendBeacon uma vez com text/plain', async () => {
    await abrirDemo();
    rede.limpar();
    act(() => emitir('crm_demo_lead_criado'));
    esconderPagina();
    expect(rede.beacon).toHaveBeenCalledTimes(1);
    const { url, blob, lote } = await corpoDoBeacon();
    expect(url).toBe(`${BASE}/public/jornada`);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type.startsWith('text/plain')).toBe(true);
    expect(lote.eventos.map((e: { nome: string }) => e.nome)).toEqual(['crm_demo_lead_criado']);
  });

  it('[C32] pagehide com eventos na fila chama sendBeacon uma vez com a mesma URL e o mesmo tipo', async () => {
    await abrirDemo();
    rede.limpar();
    act(() => emitir('crm_demo_card_movido'));
    sairDaPagina();
    expect(rede.beacon).toHaveBeenCalledTimes(1);
    const { url, blob, lote } = await corpoDoBeacon();
    expect(url).toBe(`${BASE}/public/jornada`);
    expect(blob.type.startsWith('text/plain')).toBe(true);
    expect(lote.eventos.map((e: { nome: string }) => e.nome)).toEqual(['crm_demo_card_movido']);
  });

  it.each([
    ['hidden com a fila vazia', () => esconderPagina(), false],
    ['pagehide com a fila vazia', () => sairDaPagina(), false],
    ['visible com a fila cheia', () => { definirVisibilidade('visible'); document.dispatchEvent(new Event('visibilitychange')); }, true],
  ])('[C33] %s não envia nada', async (_nome, gesto, comFila) => {
    await abrirDemo();
    rede.limpar();
    if (comFila) act(() => emitir('crm_demo_lead_criado'));
    gesto();
    expect(rede.beacon).not.toHaveBeenCalled();
    expect(rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/jornada'))).toHaveLength(0);
  });

  it('[C34] hidden seguido de pagehide envia os eventos uma vez só', async () => {
    await abrirDemo();
    rede.limpar();
    act(() => emitir('crm_demo_lead_criado'));
    esconderPagina();
    sairDaPagina();
    expect(rede.beacon).toHaveBeenCalledTimes(1);
    expect(await rede.nomes()).toEqual(['crm_demo_lead_criado']);
  });
});

describe('jornada da demo: pedidos públicos, remontagem e StrictMode', () => {
  it('[C40] a flag e o lote saem sem Authorization e sem credentials include, mesmo com sessão do CRM', async () => {
    const sessao = { email: 'dono@exemplo.com', token: 'token-secreto-do-crm', tenantId: 't1', tenantName: 'Clínica' };
    window.localStorage.setItem('auth-storage', JSON.stringify({ state: { session: sessao, isAuthenticated: true }, version: 0 }));
    useAuthStore.setState({ session: sessao as never, isAuthenticated: true });
    await abrirDemo();
    act(() => emitir('crm_demo_lead_criado'));
    esconderPagina();
    const pedidos = rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/flags') || p.url.endsWith('/public/jornada'));
    expect(pedidos.map((p) => p.url.split('/public/')[1]).sort()).toEqual(['flags', 'jornada', 'jornada']);
    for (const pedido of pedidos) {
      expect(new Headers(pedido.init?.headers).has('Authorization')).toBe(false);
      expect(pedido.init?.credentials).not.toBe('include');
    }
    expect(JSON.stringify(await rede.lotes())).not.toContain('token-secreto-do-crm');
  });

  it('[C41] Recomeçar demonstração não lê a flag de novo, não repete crm_demo_aberta e mantém as chaves', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirDemo();
    const antes = [guardado(CHAVE_VISITANTE), window.sessionStorage.getItem(CHAVE_VISITA)];
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 20));
    });
    esconderPagina();
    expect(rede.pedidosDeFlag).toHaveLength(1);
    expect((await rede.nomes()).filter((nome) => nome === 'crm_demo_aberta')).toHaveLength(1);
    expect([guardado(CHAVE_VISITANTE), window.sessionStorage.getItem(CHAVE_VISITA)]).toEqual(antes);
  });

  it('[C42] sob StrictMode a demo lê a flag uma vez e emite um só crm_demo_aberta', async () => {
    await abrirDemo('', true);
    esconderPagina();
    sairDaPagina();
    expect(rede.pedidosDeFlag).toHaveLength(1);
    expect((await rede.nomes()).filter((nome) => nome === 'crm_demo_aberta')).toHaveLength(1);
  });
});
