import axios from 'axios';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { responderPelaDemo } from '@/demo/adaptador';
import { useAuthStore } from '@/store/authStore';
import KanbanDoCrm from '@/app/(dashboard)/kanban/page';
import { AcessosProvider } from '@/contexts/AcessosContext';
import { TenantProvider } from '@/contexts/TenantContext';
import { CHAVE_VISITA, CHAVE_VISITANTE, S, V, chavesDeJornada, definirGpc, desinstalarRede, esconderPagina, instalarRede, type Rede } from '@/test/jornadaDaDemo';
import {
  AGORA,
  abrirFicha,
  abrirQuadro,
  arrastar,
  clicarEmConhecerOsPlanos,
  criarLead,
  dnd,
  encerrarJornada,
  faixa,
  fecharFicha,
  ligarRede,
  montarQuadro,
  nav,
  prepararJornada,
  quadroPronto,
  regiao,
  rede,
} from '@/test/jornadaDaDemoTela';

// plano crm-demonstracao-jornada, S1: quando a jornada fica desligada, pendente ou falha, e a demo
// fora de /demo. O resto dos testes de gesto está em demo.jornada.test.tsx; os helpers, em src/test.
// Relógio: só `Date` é falso (2026-12-09 12:00 em Brasília).

const LEADS_DE_EXEMPLO = ['Mariana Costa', 'Rafael Lima', 'Beatriz Nogueira', 'José Almeida', 'Camila Ribeiro', 'Paulo Henrique Souza', 'Fernanda Duarte', 'Luciana Martins', 'Carlos Eduardo Pires', 'Ana Paula Ferreira'];

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));
vi.mock('@/lib/pkce', () => ({ redirectToHostedUI: vi.fn(async () => {}), logoutFromHostedUI: vi.fn() }));
vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: any) => {
    dnd.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), droppableProps: {}, placeholder: null }, {}),
  Draggable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), dragHandleProps: {} }, {}),
}));
vi.mock('xlsx', () => ({ utils: {}, writeFile: vi.fn() }));

beforeEach(() => prepararJornada());
afterEach(() => encerrarJornada());

const CAUSAS: Array<[string, () => Rede | undefined]> = [
  ['a flag jornada-do-visitante desligada', () => instalarRede({ flag: 'desligada' })],
  ['a flag ausente da resposta', () => instalarRede({ flag: 'ausente' })],
  ['POST /public/flags com 500', () => instalarRede({ flag: '500' })],
  ['o fetch rejeitado', () => instalarRede({ flag: 'rejeita' })],
  ['o corpo da resposta que não é JSON', () => instalarRede({ flag: 'naoJson' })],
  ['NEXT_PUBLIC_API_GATEWAY_URL ausente', () => instalarRede({ base: null })],
  ['navigator.globalPrivacyControl true', () => definirGpc(true)],
];

describe('jornada da demo: desligada', () => {
  // Cada causa troca a rede falsa do beforeEach; a GPC só soma o sinal a uma rede ligada.
  it.each(CAUSAS)('[C8] com %s a demo não cria chave, não envia lote e não usa sendBeacon', async (_causa, causa) => {
    const user = userEvent.setup();
    desinstalarRede();
    const criada = causa();
    ligarRede(criada ?? instalarRede());
    if (!criada) definirGpc(true);
    montarQuadro(`?visitante=${V}&visita=${S}`);
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });
    await clicarEmConhecerOsPlanos(user, faixa());
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    expect(chavesDeJornada()).toEqual([]);
    expect(window.localStorage.getItem(CHAVE_VISITANTE)).toBeNull();
    expect(window.sessionStorage.getItem(CHAVE_VISITA)).toBeNull();
    expect(rede.beacon).not.toHaveBeenCalled();
    expect(rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/jornada'))).toEqual([]);
  });

  it.each(CAUSAS)('[C9] com %s o quadro mostra os 10 leads e cria o card Maria Teste', async (_causa, causa) => {
    const user = userEvent.setup();
    desinstalarRede();
    const criada = causa();
    ligarRede(criada ?? instalarRede());
    if (!criada) definirGpc(true);
    montarQuadro();
    await quadroPronto();
    for (const nome of LEADS_DE_EXEMPLO) expect(screen.getByText(nome)).toBeInTheDocument();
    await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', origem: 'Indicação' });
    expect(within(regiao('Novos Leads')).getByText('Maria Teste')).toBeInTheDocument();
  });
});

describe('jornada da demo: flag ainda não respondeu', () => {
  it('[C35] com a flag pendente nada é gravado nem enviado; ao responder true o primeiro lote leva aberta e lead_criado', async () => {
    const user = userEvent.setup();
    desinstalarRede();
    ligarRede(instalarRede({ flag: 'pendente' }));
    montarQuadro();
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });
    expect(chavesDeJornada()).toEqual([]);
    expect(rede.todosOsPedidos.map((p) => p.url)).toEqual(['https://api.teste/public/flags']);

    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(rede.envios.length).toBe(1));
    expect((await rede.lotes())[0].eventos.map((e) => e.nome)).toEqual(['crm_demo_aberta', 'crm_demo_lead_criado']);
  });

  it('[C35] com a flag pendente respondendo false nada sai e nenhuma chave nasce', async () => {
    const user = userEvent.setup();
    desinstalarRede();
    ligarRede(instalarRede({ flag: 'pendente' }));
    montarQuadro();
    await quadroPronto();
    await criarLead(user, { nome: 'Maria Teste' });

    await act(async () => {
      rede.responderFlag(false);
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    esconderPagina();
    expect(rede.envios).toEqual([]);
    expect(chavesDeJornada()).toEqual([]);
  });

  // Cada clique no link, ao passar pelo document (depois do React, antes do window que o segura no
  // jsdom): se o link deixou o navegador sair e quantos sendBeacon já tinham saído.
  function observarSaidas() {
    const saidas: Array<{ sai: boolean; beacons: number }> = [];
    const anotar = (evento: Event) => {
      if (!(evento.target as HTMLElement | null)?.closest?.('a[href]')) return;
      saidas.push({ sai: !evento.defaultPrevented, beacons: rede.beacon.mock.calls.length });
    };
    document.addEventListener('click', anotar);
    return { saidas, parar: () => document.removeEventListener('click', anotar) };
  }

  async function quadroComAFlagPendente() {
    desinstalarRede();
    ligarRede(instalarRede({ flag: 'pendente' }));
    montarQuadro();
    await quadroPronto();
  }

  it('[C50] com a flag pendente, "Conhecer os planos" segura a saída até a flag responder true e sai depois do lote com aberta e planos', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    expect(saidas).toEqual([{ sai: false, beacons: 0 }]);

    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(saidas).toHaveLength(2));
    parar();
    expect(saidas[1]).toEqual({ sai: true, beacons: 1 });
    expect((await rede.lotes())[0].eventos.map((e) => e.nome)).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });

  it('[C50] com a flag pendente respondendo false, "Conhecer os planos" sai sem enviar nada', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    await act(async () => {
      rede.responderFlag(false);
    });
    await waitFor(() => expect(saidas).toHaveLength(2));
    parar();
    expect(saidas).toEqual([{ sai: false, beacons: 0 }, { sai: true, beacons: 0 }]);
    expect(rede.envios).toEqual([]);
  });

  it('[C50] com a flag que não responde, "Conhecer os planos" segura a saída por 1000 ms e sai sem enviar', async () => {
    await quadroComAFlagPendente();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(AGORA);
    const { saidas, parar } = observarSaidas();
    fireEvent.click(within(faixa()).getByRole('link', { name: 'Conhecer os planos' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(saidas).toEqual([{ sai: false, beacons: 0 }]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    parar();
    expect(saidas).toEqual([{ sai: false, beacons: 0 }, { sai: true, beacons: 0 }]);
    expect(rede.envios).toEqual([]);
  });

  it('[C50] com a flag pendente, um segundo clique durante a espera não sai nem emite outro crm_demo_planos', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await clicarEmConhecerOsPlanos(user, faixa());
    await clicarEmConhecerOsPlanos(user, faixa());
    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(saidas).toHaveLength(3));
    parar();
    expect(saidas.map((s) => s.sai)).toEqual([false, false, true]);
    expect(await rede.nomes()).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });

  it('[C50] com a flag pendente, o clique com Ctrl (outra aba) não é segurado e o evento sai quando a flag responde true', async () => {
    const user = userEvent.setup();
    await quadroComAFlagPendente();
    const { saidas, parar } = observarSaidas();
    await user.keyboard('{Control>}');
    await clicarEmConhecerOsPlanos(user, faixa());
    await user.keyboard('{/Control}');
    expect(saidas).toEqual([{ sai: true, beacons: 0 }]);
    await act(async () => {
      rede.responderFlag(true);
    });
    await waitFor(() => expect(rede.envios.length).toBe(1));
    parar();
    expect(saidas).toHaveLength(1);
    expect(await rede.nomes()).toEqual(['crm_demo_aberta', 'crm_demo_planos']);
  });
});

describe('jornada da demo: falhas', () => {
  const FALHAS = [
    ['o fetch rejeitado', { beacon: 'ausente', envio: 'rejeita' }],
    ['o fetch com 500', { beacon: 'ausente', envio: '500' }],
    ['o sendBeacon devolvendo false', { beacon: 'false' }],
    ['o sendBeacon lançando erro', { beacon: 'lanca' }],
  ] as const;

  it.each(FALHAS)('[C37] com %s a demo segue, sem texto de erro nem retentativa', async (_nome, opcoes) => {
    const user = userEvent.setup();
    desinstalarRede();
    ligarRede(instalarRede(opcoes));
    const erros: unknown[] = [];
    const registrar = (evento: Event | PromiseRejectionEvent) => erros.push(evento);
    window.addEventListener('error', registrar);
    window.addEventListener('unhandledrejection', registrar);
    await abrirQuadro();
    await criarLead(user, { nome: 'Maria Teste' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
    vi.setSystemTime(AGORA);
    esconderPagina();
    await vi.advanceTimersByTimeAsync(1000);
    const chamadasDoEnvio = () => rede.todosOsPedidos.filter((p) => p.url.endsWith('/public/jornada')).length;
    const depoisDoEnvio = chamadasDoEnvio();
    expect(depoisDoEnvio).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(chamadasDoEnvio()).toBe(depoisDoEnvio);
    expect(screen.getByText('Maria Teste')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(erros).toEqual([]);
    window.removeEventListener('error', registrar);
    window.removeEventListener('unhandledrejection', registrar);
  });

  const ARMAZENAMENTO = [
    ['localStorage.getItem lançando', 'getItem', 'local', new DOMException('negado', 'SecurityError')],
    ['localStorage.setItem lançando QuotaExceededError', 'setItem', 'local', new DOMException('cheio', 'QuotaExceededError')],
    ['sessionStorage.setItem lançando', 'setItem', 'sessao', new DOMException('negado', 'SecurityError')],
  ] as const;

  it.each(ARMAZENAMENTO)('[C38] com %s a jornada não envia e a demo abre', async (_nome, metodo, qual, erro) => {
    // Só as chaves da jornada falham: a demo guarda os dados dela por conta própria.
    const original = Storage.prototype[metodo];
    vi.spyOn(Storage.prototype, metodo).mockImplementation(function (this: Storage, chave: string, valor?: string) {
      const alvo = qual === 'local' ? window.localStorage : window.sessionStorage;
      if (this === alvo && (chave === CHAVE_VISITANTE || chave === CHAVE_VISITA)) throw erro;
      return (original as (c: string, v?: string) => unknown).call(this, chave, valor);
    } as never);
    montarQuadro();
    await quadroPronto();
    for (const nome of LEADS_DE_EXEMPLO) expect(screen.getByText(nome)).toBeInTheDocument();
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });
    expect(rede.envios).toEqual([]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('jornada da demo: fora da demo', () => {
  it('[C43] numa tela do CRM com login os gestos não chamam flag nem jornada e não criam chave', async () => {
    const user = userEvent.setup();
    // A demo abriu antes, na mesma carga (flag ligada, ids válidos): sair dela desliga a jornada.
    const demo = await abrirQuadro(`?visitante=${V}&visita=${S}`);
    demo.unmount();
    window.localStorage.clear();
    window.sessionStorage.clear();
    rede.limpar();

    // Fora de /demo o `api` usa o adaptador padrão do axios; aqui ele devolve o módulo local.
    vi.spyOn(axios, 'getAdapter').mockReturnValue((config) => responderPelaDemo(config));
    nav.pathname = '/kanban';
    window.history.pushState({}, '', `/kanban?visitante=${V}&visita=${S}`);
    const sessao = { email: 'dono@exemplo.com', token: 'tk', tenantId: 'demo-tenant', tenantName: 'Clínica', role: 'GlobalAdmin' };
    useAuthStore.setState({ session: sessao as never, isAuthenticated: true });
    render(
      <TenantProvider>
        <AcessosProvider>
          <KanbanDoCrm />
        </AcessosProvider>
      </TenantProvider>,
    );
    await quadroPronto();

    await criarLead(user, { nome: 'Maria Teste' });
    await arrastar('demo-lead-02', 'NOVO', 'ATENDIMENTO');
    await fecharFicha(user);
    await abrirFicha(user, 'Mariana Costa');
    esconderPagina();
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 30));
    });

    expect(rede.todosOsPedidos).toEqual([]);
    expect(rede.beacon).not.toHaveBeenCalled();
    expect(chavesDeJornada()).toEqual([]);

    // Voltar à demo na mesma carga: o que o visitante fez nas telas com login não ficou na fila.
    cleanup();
    useAuthStore.setState({ session: null, isAuthenticated: false });
    montarQuadro();
    await quadroPronto();
    esconderPagina();
    expect(await rede.nomes()).toEqual([]);
  }, 60000);
});
