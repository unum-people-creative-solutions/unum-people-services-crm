import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { MENSAGEM_DO_MOTIVO } from '@/lib/origens';
import api, { FunilService, OrigensService } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { mensagemDeErroDoFunil } from '../(dashboard)/kanban/_components/EditorDoFunil';
import DemoLayout from './layout';
import DemoPage from './page';

// spec crm-demonstracao, S3: o editor do funil, o editor de origens, os filtros e a busca de cliente
// montados sob /demo, respondidos pelo módulo local. Os testes montam a página real e não mocam
// @/services/api. Relógio: só `Date` é falso (2026-12-09 12:00 em Brasília, quarta-feira).

const nav = vi.hoisted(() => ({ pathname: '/demo', params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => nav.params,
}));

vi.mock('@/lib/pkce', () => ({
  redirectToHostedUI: vi.fn(async () => {}),
  logoutFromHostedUI: vi.fn(),
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: any) => <div>{children}</div>,
  Droppable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), droppableProps: {}, placeholder: null }, {}),
  Draggable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), dragHandleProps: {} }, {}),
}));

vi.mock('xlsx', () => ({ utils: {}, writeFile: vi.fn() }));

const AGORA = new Date('2026-12-09T12:00:00-03:00');

function abrir() {
  nav.pathname = '/demo';
  window.history.pushState({}, '', '/demo');
  return render(
    <AuthGuard>
      <DemoLayout>
        <DemoPage />
      </DemoLayout>
    </AuthGuard>,
  );
}

const regiao = (nome: string) => screen.getByRole('region', { name: nome });
const nomesDasColunas = () => screen.getAllByRole('region').map((coluna) => coluna.getAttribute('aria-label'));

async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

type Usuario = ReturnType<typeof userEvent.setup>;

async function abrirEditorDoFunil(user: Usuario) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  const [botao] = await screen.findAllByRole('button', { name: 'Editar funil' });
  await user.click(botao);
  await screen.findByRole('textbox', { name: 'Nome da coluna Novos Leads' });
}

async function abrirEditorDeOrigens(user: Usuario) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByRole('button', { name: /Novo Lead Manual/i })[0]);
  await screen.findByRole('combobox', { name: 'Origem' });
  await user.click(await screen.findByRole('button', { name: 'Editar origens' }));
  return screen.findByRole('dialog', { name: 'Origens' });
}

async function abrirFiltros(user: Usuario) {
  const botao = screen.getByRole('button', { name: /^Filtros/ });
  if (botao.getAttribute('aria-expanded') !== 'true') await user.click(botao);
}

const assentar = () => act(async () => { await new Promise((resolver) => setTimeout(resolver, 50)); });

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.pushState({}, '', '/demo');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

describe('demonstração do CRM, S3: editor do funil', () => {
  it('[C36] salvar o funil com a etapa "Proposta" entre Em Atendimento e Agendados mostra a coluna nessa posição, também depois de recarregar, e GET devolve a versao seguinte', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    await abrirEditorDoFunil(user);

    await user.click(screen.getByRole('button', { name: 'Adicionar coluna' }));
    await user.click(within(regiao('Nova etapa')).getByRole('button', { name: 'Mover para a esquerda' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da coluna Nova etapa' }), { target: { value: 'Proposta' } });
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    const esperado = ['Novos Leads', 'Em Atendimento', 'Proposta', 'Agendados', 'Ganho (Conversão)', 'Perdido'];
    await waitFor(() => expect(nomesDasColunas()).toEqual(esperado));
    expect(screen.queryByRole('textbox', { name: /Nome da coluna/ })).not.toBeInTheDocument();
    expect((await FunilService.ler()).versao).toBe(1);

    cleanup();
    abrir();
    await quadroPronto();
    expect(nomesDasColunas()).toEqual(esperado);
  });

  it('[C38] o editor mostra a mensagem do CRM com login para nome repetido, 11 colunas e nome de 31 caracteres', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    await abrirEditorDoFunil(user);

    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da coluna Agendados' }), { target: { value: 'Em Atendimento' } });
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Duas colunas não podem ter o mesmo nome.')).toBeInTheDocument();

    // as duas colunas se chamam "Em Atendimento": a segunda volta a ser Agendados
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Nome da coluna Em Atendimento' })[1], { target: { value: 'Agendados' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da coluna Em Atendimento' }), { target: { value: 'x'.repeat(31) } });
    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(await screen.findByText('Cada coluna precisa de um nome de 1 a 30 caracteres.')).toBeInTheDocument();
    expect(screen.queryByText('Duas colunas não podem ter o mesmo nome.')).not.toBeInTheDocument();

    // O editor não deixa montar 11 colunas (o + trava em 10): a recusa de 11 etapas é a que a
    // demo devolve pela rota, lida pelo mesmo mapa de mensagens do editor.
    const atual = await FunilService.ler();
    const onze = [
      ...atual.etapas.slice(0, 3).map(({ id, nome }) => ({ id, nome })),
      ...Array.from({ length: 6 }, (_, i) => ({ nome: `Extra ${i + 1}` })),
      ...atual.etapas.slice(3).map(({ id, nome }) => ({ id, nome })),
    ];
    const recusa = await FunilService.salvar(atual.versao, onze).then(() => null, (erro) => erro);
    expect(mensagemDeErroDoFunil(recusa, new Map()).texto).toBe('O funil pode ter no máximo 10 colunas.');
  });

  it('[C39] remover Em Atendimento enquanto tem leads mostra a mensagem e a coluna continua', async () => {
    // Em Atendimento começa vazia na tela; um lead volta para ela por baixo antes de salvar.
    const doAtendimento = (await api.get('/leads?status=ATENDIMENTO')).data as { id: string }[];
    expect(doAtendimento).toHaveLength(2);
    for (const lead of doAtendimento) await api.put(`/leads/${lead.id}`, { status: 'NOVO' });

    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    await abrirEditorDoFunil(user);

    await api.put(`/leads/${doAtendimento[0].id}`, { status: 'ATENDIMENTO' });
    await user.click(within(regiao('Em Atendimento')).getByRole('button', { name: 'Remover coluna' }));
    expect(screen.queryByRole('region', { name: 'Em Atendimento' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText('A coluna Em Atendimento tem leads. Mova os leads antes de remover.')).toBeInTheDocument();
    expect((await FunilService.ler()).etapas.map((etapa) => etapa.nome)).toContain('Em Atendimento');
    expect((await FunilService.ler()).versao).toBe(0);
  });
});

describe('demonstração do CRM, S3: editor de origens', () => {
  it('[C41] salvar a lista com "Feira" a mais faz o campo Origem do novo lead oferecer "Feira", também depois de recarregar', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const dialogo = await abrirEditorDeOrigens(user);

    await user.type(within(dialogo).getByLabelText('Nova origem'), 'Feira');
    await user.click(within(dialogo).getByRole('button', { name: 'Adicionar' }));
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Origens' })).not.toBeInTheDocument());
    expect(within(screen.getByRole('combobox', { name: 'Origem' })).getByRole('option', { name: 'Feira' })).toBeInTheDocument();
    expect((await OrigensService.ler()).itens).toEqual(['Indicação', 'WhatsApp', 'Instagram', 'Facebook', 'Outro', 'Feira']);

    cleanup();
    abrir();
    await quadroPronto();
    await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
    await user.click(screen.getAllByRole('button', { name: /Novo Lead Manual/i })[0]);
    const campo = await screen.findByRole('combobox', { name: 'Origem' });
    await waitFor(() => expect(within(campo).getByRole('option', { name: 'Feira' })).toBeInTheDocument());
  });

  it('[C43] o editor mostra a mensagem do CRM com login para lista vazia, item repetido, 21 itens e nome de 31 caracteres', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();
    const dialogo = await abrirEditorDeOrigens(user);
    const campo = () => within(dialogo).getByLabelText('Nova origem');
    const adicionar = async (nome: string) => {
      await user.clear(campo());
      await user.type(campo(), nome);
      await user.click(within(dialogo).getByRole('button', { name: 'Adicionar' }));
    };

    await adicionar('indicacao');
    expect(await within(dialogo).findByText('Essa origem já existe.')).toBeInTheDocument();

    await adicionar('x');
    fireEvent.change(campo(), { target: { value: 'x'.repeat(31) } });
    await user.click(within(dialogo).getByRole('button', { name: 'Adicionar' }));
    expect(await within(dialogo).findByText('O nome pode ter no máximo 30 caracteres.')).toBeInTheDocument();

    for (let n = 1; n <= 14; n++) await adicionar(`Extra ${n}`);
    await adicionar('Vigésima primeira');
    expect(await within(dialogo).findByText('A lista pode ter no máximo 20 origens.')).toBeInTheDocument();

    await user.clear(campo());
    for (let botoes = within(dialogo).queryAllByRole('button', { name: /^Remover / }); botoes.length > 0; botoes = within(dialogo).queryAllByRole('button', { name: /^Remover / })) {
      await user.click(botoes[0]);
    }
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    expect(await within(dialogo).findByText('Mantenha ao menos uma origem.')).toBeInTheDocument();

    // As quatro recusas que a demo devolve pela rota são as que o editor sabe ler.
    const atual = await OrigensService.ler();
    const lista = (n: number) => Array.from({ length: n }, (_, i) => `Origem ${i + 1}`);
    const casos: [string[], keyof typeof MENSAGEM_DO_MOTIVO][] = [
      [[], 'vazia'],
      [['Feira', 'feira'], 'duplicada'],
      [lista(21), 'limite'],
      [['x'.repeat(31)], 'nome_longo'],
    ];
    for (const [itens, motivo] of casos) {
      const recusa = await OrigensService.salvar(atual.versao, itens).then(() => null, (erro) => erro);
      expect(recusa?.response?.status, motivo).toBe(400);
      expect(recusa?.response?.data, motivo).toMatchObject({ error: 'origens_invalidas', motivo });
      expect(MENSAGEM_DO_MOTIVO[recusa.response.data.motivo as keyof typeof MENSAGEM_DO_MOTIVO]).toBeTruthy();
    }
  });
});

describe('demonstração do CRM, S3: filtros e busca', () => {
  it('[C44] "Hoje" mostra só os leads com atividade pendente do dia e "Adiados" só o lead adiado, e os dois deixam os demais de fora', async () => {
    const rafael = ((await api.get('/leads?status=NOVO')).data as { id: string; nome: string }[]).find((lead) => lead.nome === 'Rafael Lima')!;
    const amanha = new Date(AGORA.getTime() + 21 * 60 * 60 * 1000).toISOString();
    await api.post(`/leads/${rafael.id}/adiar`, { vence_em: amanha });

    const user = userEvent.setup();
    abrir();
    await screen.findByText('Mariana Costa');
    await assentar();
    await abrirFiltros(user);

    await user.click(screen.getByRole('button', { name: 'Hoje' }));
    await waitFor(() => expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument());
    expect(within(regiao('Agendados')).getByText('Paulo Henrique Souza')).toBeInTheDocument();
    // José Almeida tem uma ligação pendente vencida 26 h antes (ontem em Brasília): `temPendenteHoje` só aceita o mesmo dia, então fica de fora.
    for (const fora of ['Mariana Costa', 'Rafael Lima', 'Beatriz Nogueira', 'José Almeida', 'Camila Ribeiro', 'Fernanda Duarte', 'Luciana Martins', 'Carlos Eduardo Pires', 'Ana Paula Ferreira']) {
      expect(screen.queryByText(fora), fora).not.toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: 'Hoje' }));
    await user.click(screen.getByRole('button', { name: 'Adiados (1)' }));
    await waitFor(() => expect(within(regiao('Novos Leads')).getByText('Rafael Lima')).toBeInTheDocument());
    for (const fora of ['Mariana Costa', 'Beatriz Nogueira', 'José Almeida', 'Camila Ribeiro', 'Paulo Henrique Souza', 'Fernanda Duarte', 'Luciana Martins', 'Carlos Eduardo Pires', 'Ana Paula Ferreira']) {
      expect(screen.queryByText(fora), fora).not.toBeInTheDocument();
    }
  });

  it('[C46] no campo de cliente de Nova Venda, digitar "jose" lista José, a busca da demo responde sem erro e escolher o resultado preenche o lead', async () => {
    const erros = vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
    await user.click(screen.getAllByText('Registrar Nova Venda')[0]);
    await user.type(screen.getByPlaceholderText(/Pesquisar cliente/i), 'jose');
    const resultado = await screen.findByRole('button', { name: /José Almeida/ });
    await assentar();
    expect(erros).not.toHaveBeenCalled();

    await user.click(resultado);
    expect(await screen.findByRole('button', { name: 'Trocar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /José Almeida/ })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('0,00')).toBeInTheDocument();
  });
});
