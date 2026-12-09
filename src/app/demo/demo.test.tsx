import axios from 'axios';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { lerDemo } from '@/demo/armazenamento';
import api, { TenantService } from '@/services/api';
import { useAuthStore } from '@/store/authStore';
import { redirectToHostedUI } from '@/lib/pkce';
import funilPadrao from '@/services/__fixtures__/get-crm-funil-padrao.json';
import KanbanPage from '@/app/(dashboard)/kanban/page';
import DemoLayout from './layout';
import DemoPage from './page';
import ConfiguracoesDaDemo from './configuracoes/page';

// spec crm-demonstracao, S1: as telas do CRM com login montadas sob /demo, respondidas pelo
// módulo local. Os testes montam a página real e não mocam @/services/api.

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

// O jsdom não tem layout para arrastar: o teste chama o onDragEnd que a página entrega.
const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((r: unknown) => Promise<void> | void) }));
vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children, onDragEnd }: any) => {
    dnd.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), droppableProps: {}, placeholder: null }, {}),
  Draggable: ({ children }: any) => children({ draggableProps: {}, innerRef: vi.fn(), dragHandleProps: {} }, {}),
}));

vi.mock('xlsx', () => ({ utils: {}, writeFile: vi.fn() }));

const ADAPTADOR_ORIGINAL = axios.defaults.adapter;
const rede = vi.fn(async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config }));
let xhrAberto: ReturnType<typeof vi.spyOn>;
let fetchChamado: ReturnType<typeof vi.spyOn>;

function abrir(caminho = '/demo', Pagina: () => JSX.Element = DemoPage) {
  nav.pathname = caminho;
  window.history.pushState({}, '', caminho);
  return render(
    <AuthGuard>
      <DemoLayout>
        <Pagina />
      </DemoLayout>
    </AuthGuard>,
  );
}

const regiao = (nome: string) => screen.getByRole('region', { name: nome });

async function quadroPronto() {
  await screen.findByText('Mariana Costa');
  await waitFor(() => expect(screen.queryByText(/Sincronizando/i)).not.toBeInTheDocument());
}

async function abrirNovoLead(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Menu Principal/i }));
  await user.click(screen.getAllByText('Novo Lead Manual')[0]);
  await screen.findByRole('heading', { name: /Novo Lead Manual/i });
}

async function criarLeadPelaTela(user: ReturnType<typeof userEvent.setup>, nome: string, telefone = '11988887766') {
  await abrirNovoLead(user);
  await user.type(screen.getByLabelText(/Nome/i), nome);
  await user.type(screen.getByLabelText(/WhatsApp/i), telefone);
  await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
  await within(regiao('Novos Leads')).findByText(nome);
}

async function abrirFicha(user: ReturnType<typeof userEvent.setup>, nome: string) {
  const card = screen.getByText(nome).closest('article, li, div.group, div[class*="rounded"]') as HTMLElement;
  const botoes = within(card).queryAllByRole('button', { name: 'Editar lead' });
  const botao = botoes.length ? botoes[0] : (card.parentElement && within(card.parentElement).getByRole('button', { name: 'Editar lead' }));
  await user.click(botao as HTMLElement);
  return screen.findByRole('dialog', { name: 'Ficha do lead' });
}

async function arrastar(leadId: string, de: string, para: string) {
  await act(async () => {
    await dnd.onDragEnd!({ type: 'DEFAULT', draggableId: leadId, source: { droppableId: de, index: 0 }, destination: { droppableId: para, index: 0 } });
  });
}

async function excluirPelaFicha(user: ReturnType<typeof userEvent.setup>, nome: string) {
  const ficha = await abrirFicha(user, nome);
  await user.click(within(ficha).getByRole('button', { name: 'Excluir lead' }));
  await user.type(await screen.findByPlaceholderText('Digite excluir'), 'excluir');
  await user.click(screen.getByRole('button', { name: 'Sim, excluir permanentemente' }));
}

const statusDoLead = async (id: string) => {
  const etapas = ['NOVO', 'ATENDIMENTO', 'AGENDADO', 'GANHO', 'PERDIDO'];
  for (const etapa of etapas) {
    const lista = (await api.get(`/leads?status=${etapa}`)).data as Array<{ id: string }>;
    if (lista.some((lead) => lead.id === id)) return etapa;
  }
  return null;
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.clearAllMocks();
  rede.mockClear();
  axios.defaults.adapter = rede as never;
  xhrAberto = vi.spyOn(XMLHttpRequest.prototype, 'open');
  fetchChamado = vi.spyOn(globalThis, 'fetch');
  useAuthStore.setState({ session: null, isAuthenticated: false });
  window.localStorage.clear();
  dnd.onDragEnd = null;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  axios.defaults.adapter = ADAPTADOR_ORIGINAL;
  useAuthStore.setState({ session: null, isAuthenticated: false });
});

describe('demonstração do CRM, S1', () => {
  it('[C1] o visitante sem sessão abre /demo e vê as 5 colunas do quadro, sem ir ao login, sem termos e sem tela de cobrança', async () => {
    abrir();
    await quadroPronto();

    const colunas = screen.getAllByRole('region').map((coluna) => coluna.getAttribute('aria-label'));
    expect(colunas).toEqual(['Novos Leads', 'Em Atendimento', 'Agendados', 'Ganho (Conversão)', 'Perdido']);
    expect(redirectToHostedUI).not.toHaveBeenCalled();
    expect(screen.queryByText(/Acesso bloqueado/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/termo/i)).not.toBeInTheDocument();
  });

  it('[C6] GET /crm/funil devolve o corpo de get-crm-funil-padrao.json e o quadro mostra as colunas na ordem do funil padrão', async () => {
    abrir();
    await quadroPronto();

    const resposta = await api.get('/crm/funil');
    expect(resposta.data).toEqual(funilPadrao);
    expect(resposta.data.versao).toBe(0);
    expect(resposta.data.etapas).toHaveLength(5);
    const nomes = screen.getAllByRole('region').map((coluna) => coluna.getAttribute('aria-label'));
    expect(nomes).toEqual(resposta.data.etapas.map((etapa: { nome: string }) => etapa.nome));
  });

  it('[C7] GET /crm/origens devolve Indicação, WhatsApp, Instagram, Facebook e Outro e o campo Origem do novo lead oferece as 5', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    const resposta = await api.get('/crm/origens');
    expect(resposta.data.itens).toEqual(['Indicação', 'WhatsApp', 'Instagram', 'Facebook', 'Outro']);

    await abrirNovoLead(user);
    const campo = screen.getByLabelText('Origem');
    const opcoes = within(campo).getAllByRole('option').map((opcao) => opcao.textContent);
    expect(opcoes).toEqual(['Indicação', 'WhatsApp', 'Instagram', 'Facebook', 'Outro']);
  });

  it('[C8] sob /demo, abrir o quadro, criar, editar, mover e apagar um lead, abrir a ficha e abrir /demo/configuracoes não chama o adaptador padrão, XMLHttpRequest nem fetch', async () => {
    const user = userEvent.setup();
    const { unmount } = abrir();
    await quadroPronto();

    await criarLeadPelaTela(user, 'Cliente da Rede');
    const ficha = await abrirFicha(user, 'Cliente da Rede');
    await user.clear(within(ficha).getByLabelText('Nome'));
    await user.type(within(ficha).getByLabelText('Nome'), 'Cliente Editado');
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));
    await within(regiao('Novos Leads')).findByText('Cliente Editado');
    await arrastar('demo-lead-03', 'NOVO', 'PERDIDO');
    await within(regiao('Perdido')).findByText('Beatriz Nogueira');
    await excluirPelaFicha(user, 'Cliente Editado');
    await waitFor(() => expect(screen.queryByText('Cliente Editado')).not.toBeInTheDocument());
    unmount();

    abrir('/demo/configuracoes', ConfiguracoesDaDemo);
    await screen.findByRole('heading', { name: /Configurações/i });

    expect(rede).toHaveBeenCalledTimes(0);
    expect(xhrAberto).toHaveBeenCalledTimes(0);
    expect(fetchChamado).toHaveBeenCalledTimes(0);
  });

  it('[C11] com unum_crm_demo:v1 gravada e sem sessão, abrir /kanban manda ao login e não mostra lead nenhum da demo', async () => {
    lerDemo();
    expect(window.localStorage.getItem('unum_crm_demo:v1')).not.toBeNull();

    nav.pathname = '/kanban';
    window.history.pushState({}, '', '/kanban');
    render(
      <AuthGuard>
        <KanbanPage />
      </AuthGuard>,
    );

    await waitFor(() => expect(redirectToHostedUI).toHaveBeenCalledWith('/kanban'));
    expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('[C13] com sessão do CRM com login, abrir /demo mostra os 10 leads locais, a rede recebe 0 chamadas e o auth-storage fica idêntico depois de criar um lead', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({
      session: { email: 'ana@clinica.com', name: 'Ana', tenantId: 'empresa-real', tenantName: 'Empresa Real', role: 'USER', token: 'token-real' },
      isAuthenticated: true,
    });
    const antes = window.localStorage.getItem('auth-storage');
    expect(antes).not.toBeNull();

    abrir();
    await quadroPronto();
    expect(screen.getAllByRole('button', { name: 'Editar lead' })).toHaveLength(10);
    expect(rede).toHaveBeenCalledTimes(0);

    await criarLeadPelaTela(user, 'Lead da Sessão');

    expect(rede).toHaveBeenCalledTimes(0);
    expect(window.localStorage.getItem('auth-storage')).toBe(antes);
  });

  it('ao sair de /demo, a empresa ativa do sessionStorage volta ao que era (a do CRM com login, ou nenhuma)', async () => {
    window.sessionStorage.setItem('active-tenant', 'empresa-real');
    const primeira = abrir();
    await quadroPronto();
    expect(window.sessionStorage.getItem('active-tenant')).toBe('demo-empresa');
    primeira.unmount();
    expect(window.sessionStorage.getItem('active-tenant')).toBe('empresa-real');

    window.sessionStorage.clear();
    const segunda = abrir();
    await quadroPronto();
    expect(window.sessionStorage.getItem('active-tenant')).toBe('demo-empresa');
    segunda.unmount();
    expect(window.sessionStorage.getItem('active-tenant')).toBeNull();
  });

  it('[C14] sem sessão, depois de abrir /demo e criar um lead, a chave auth-storage não existe no localStorage', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await criarLeadPelaTela(user, 'Lead sem Sessão');

    expect(window.localStorage.getItem('auth-storage')).toBeNull();
    expect(window.localStorage.getItem('unum_crm_demo:v1')).toContain('Lead sem Sessão');
  });

  it('[C15] sob /demo o Navbar tem os links Quadro e Configurações, e não mostra Sair, troca de empresa nem o link /tenants, no menu do desktop e no do celular', async () => {
    const user = userEvent.setup();
    const empresaDaDemo = { id: 'demo-empresa', nome_negocio: 'Clínica Exemplo' };
    // Operador logado: o TenantProvider lê a lista inteira (TenantService.list) e ela traz várias empresas.
    const listarEmpresas = vi.spyOn(TenantService, 'list').mockResolvedValue([empresaDaDemo, { id: 'outra', nome_negocio: 'Outra Empresa' }]);
    useAuthStore.setState({
      session: { email: 'op@unum.com', name: 'Operadora', tenantId: 'empresa-real', role: 'GlobalAdmin', token: 'token-real' },
      isAuthenticated: true,
    });
    abrir();
    await quadroPronto();
    // O seletor só existiria depois que a lista de empresas chega ao TenantProvider: sem esperar por ela,
    // a ausência abaixo passaria só porque a lista ainda não chegou.
    await waitFor(() => expect(listarEmpresas).toHaveBeenCalled());
    await act(async () => {
      await listarEmpresas.mock.results[0].value;
    });
    // O seletor do desktop fica à vista no Navbar, com o menu fechado: é o botão com o nome da empresa ativa.
    expect(screen.queryByRole('button', { name: 'Clínica Exemplo' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Menu Principal/i }));

    const quadro = screen.getAllByRole('link', { name: 'Quadro' });
    const configuracoes = screen.getAllByRole('link', { name: 'Configurações' });
    expect(quadro).toHaveLength(2);
    expect(quadro.map((link) => link.getAttribute('href'))).toEqual(['/demo', '/demo']);
    expect(configuracoes).toHaveLength(2);
    expect(configuracoes.map((link) => link.getAttribute('href'))).toEqual(['/demo/configuracoes', '/demo/configuracoes']);

    expect(screen.queryByText(/Sair/i)).not.toBeInTheDocument();
    // Nome e papel do operador vêm do mesmo bloco que "Sair"; "Minhas Contas" é a troca de empresa do menu do celular.
    expect(screen.queryByText('Operadora')).not.toBeInTheDocument();
    expect(screen.queryByText('GlobalAdmin')).not.toBeInTheDocument();
    expect(screen.queryByText('Minhas Contas')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clínica Exemplo' })).not.toBeInTheDocument();
    expect(screen.queryByText('Outra Empresa')).not.toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    const destinos = screen.getAllByRole('link').map((link) => link.getAttribute('href') ?? '');
    expect(destinos.filter((href) => href.startsWith('/tenants') || href.startsWith('/kanban') || href.startsWith('/settings'))).toEqual([]);
  });

  it('[C16] criar um lead com nome Maria Teste, telefone (11) 98888-7766 e origem Indicação põe o card Maria Teste em Novos Leads', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'Maria Teste');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    await user.selectOptions(screen.getByLabelText('Origem'), 'Indicação');
    await user.click(screen.getByRole('button', { name: /Criar Lead/i }));

    const card = await within(regiao('Novos Leads')).findByText('Maria Teste');
    expect(card).toBeInTheDocument();
    const gravado = (await api.get('/leads?status=NOVO')).data.find((lead: { nome: string }) => lead.nome === 'Maria Teste');
    expect(gravado).toMatchObject({ telefone: '(11) 98888-7766', origem: 'Indicação', status: 'NOVO' });
  });

  it('[C17] o modal de novo lead da demo mostra as mensagens de validação para nome de 1 letra, telefone de 9 dígitos, e-mail a@ e CPF 111.111.111-11', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'M');
    await user.type(screen.getByLabelText(/WhatsApp/i), '119888776');
    await user.type(screen.getByLabelText(/E-mail/i), 'a@');
    await user.type(screen.getByLabelText(/CPF/i), '11111111111');
    fireEvent.submit(screen.getByRole('button', { name: /Criar Lead/i }).closest('form') as HTMLFormElement);

    expect(await screen.findByText('Nome deve ter pelo menos 2 caracteres')).toBeInTheDocument();
    expect(screen.getByText('Telefone deve ter 10 ou 11 dígitos')).toBeInTheDocument();
    expect(screen.getByText('E-mail inválido')).toBeInTheDocument();
    expect(screen.getByText('CPF inválido')).toBeInTheDocument();
  });

  it('[C19] editar nome, telefone, e-mail, CPF, nascimento, origem e anotações de um lead pela ficha mostra os 7 valores novos na ficha, e o nome novo no card', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    const ficha = await abrirFicha(user, 'Mariana Costa');
    const trocar = async (rotulo: string, valor: string) => {
      const campo = within(ficha).getByLabelText(rotulo);
      await user.clear(campo);
      await user.type(campo, valor);
    };
    await trocar('Nome', 'Mariana Editada');
    await trocar('E-mail', 'mariana.nova@exemplo.com.br');
    await trocar('CPF', '52998224725');
    await trocar('WhatsApp', '11977776655');
    fireEvent.change(within(ficha).getByLabelText('Data de Nascimento'), { target: { value: '1990-05-17' } });
    await user.selectOptions(within(ficha).getByLabelText('Origem'), 'Facebook');
    await trocar('Anotações', 'Prefere ligação depois das 18h');
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));

    await within(regiao('Novos Leads')).findByText('Mariana Editada');
    expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument();

    const reaberta = await abrirFicha(user, 'Mariana Editada');
    expect(within(reaberta).getByLabelText('Nome')).toHaveValue('Mariana Editada');
    expect(within(reaberta).getByLabelText('E-mail')).toHaveValue('mariana.nova@exemplo.com.br');
    expect(within(reaberta).getByLabelText('CPF')).toHaveValue('529.982.247-25');
    expect(within(reaberta).getByLabelText('WhatsApp')).toHaveValue('(11) 97777-6655');
    expect(within(reaberta).getByLabelText('Data de Nascimento')).toHaveValue('1990-05-17');
    expect(within(reaberta).getByLabelText('Origem')).toHaveValue('Facebook');
    expect(within(reaberta).getByLabelText('Anotações')).toHaveValue('Prefere ligação depois das 18h');
  });

  // Sob /demo a aba Dados da ficha tem o campo Anotações (AC S1.8); na conta com login a ficha com histórico
  // segue sem ele (kanban.interacoes.test.tsx). A rota é provada no [C19] de src/demo/demo.api.test.ts.
  it('[C19] as anotações digitadas em Novo Lead Manual aparecem no campo da ficha, e apagá-las pela ficha deixa o campo vazio', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'Lead com Anotações');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    await user.type(screen.getByPlaceholderText('Observações iniciais...'), 'Prefere contato à tarde');
    await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
    await within(regiao('Novos Leads')).findByText('Lead com Anotações');

    const ficha = await abrirFicha(user, 'Lead com Anotações');
    const campo = within(ficha).getByLabelText('Anotações');
    expect(campo).toHaveValue('Prefere contato à tarde');
    await user.clear(campo);
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Ficha do lead/i })).not.toBeInTheDocument());

    const reaberta = await abrirFicha(user, 'Lead com Anotações');
    expect(within(reaberta).getByLabelText('Anotações')).toHaveValue('');
    const lido = (await api.get('/leads?status=NOVO')).data.find((lead: { nome: string }) => lead.nome === 'Lead com Anotações');
    expect(lido.anotacoes ?? '').toBe('');
  });

  it('[C20] apagar um lead e confirmar tira o card do quadro; apagar e cancelar deixa o card', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    const ficha = await abrirFicha(user, 'Mariana Costa');
    await user.click(within(ficha).getByRole('button', { name: 'Excluir lead' }));
    await screen.findByRole('heading', { name: /Excluir Mariana Costa\?/ });
    const cancelar = screen.getAllByRole('button', { name: 'Cancelar' });
    await user.click(cancelar[cancelar.length - 1]);
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Excluir Mariana Costa\?/ })).not.toBeInTheDocument());
    expect(screen.getByText('Mariana Costa')).toBeInTheDocument();
    expect(await statusDoLead('demo-lead-01')).toBe('NOVO');

    await excluirPelaFicha(user, 'Mariana Costa');

    await waitFor(() => expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument());
    expect(await statusDoLead('demo-lead-01')).toBeNull();
  });

  it('[C21] arrastar um card muda a etapa com as perguntas do CRM com login e as flags ligadas, nos 5 destinos', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    // → Em Atendimento e → Perdido: movem sem pergunta
    await arrastar('demo-lead-01', 'NOVO', 'ATENDIMENTO');
    await within(regiao('Em Atendimento')).findByText('Mariana Costa');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await statusDoLead('demo-lead-01')).toBe('ATENDIMENTO');

    await arrastar('demo-lead-02', 'NOVO', 'PERDIDO');
    await within(regiao('Perdido')).findByText('Rafael Lima');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await statusDoLead('demo-lead-02')).toBe('PERDIDO');

    // → Agendados: move e abre a ficha na ação de consulta
    await arrastar('demo-lead-03', 'NOVO', 'AGENDADO');
    const fichaDaConsulta = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    expect(within(fichaDaConsulta).getByRole('tab', { name: 'Atividades' })).toHaveAttribute('aria-selected', 'true');
    expect(within(fichaDaConsulta).getByLabelText('Tipo')).toHaveValue('consulta');
    expect(await statusDoLead('demo-lead-03')).toBe('AGENDADO');
    await user.click(within(fichaDaConsulta).getAllByRole('button', { name: 'Fechar' })[0]);

    // → Ganho: abre a ficha na ação de venda e só move depois da venda registrada
    await arrastar('demo-lead-05', 'ATENDIMENTO', 'GANHO');
    const fichaDaVenda = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    expect(within(fichaDaVenda).getByRole('tab', { name: 'Vendas' })).toHaveAttribute('aria-selected', 'true');
    expect(await statusDoLead('demo-lead-05')).toBe('ATENDIMENTO');
    const formulario = within(fichaDaVenda).getByRole('form', { name: 'Nova venda' });
    await user.type(within(formulario).getByLabelText('Valor'), '350');
    fireEvent.change(within(formulario).getByLabelText('Data'), { target: { value: '2026-12-05' } });
    await user.click(within(formulario).getByRole('button', { name: 'Registrar venda' }));
    await waitFor(async () => expect(await statusDoLead('demo-lead-05')).toBe('GANHO'));
    const aindaAberta = screen.queryByRole('dialog', { name: 'Ficha do lead' });
    if (aindaAberta) await user.click(within(aindaAberta).getAllByRole('button', { name: 'Fechar' })[0]);

    // Ganho → Em Atendimento: pede a confirmação de mover para trás
    await arrastar('demo-lead-08', 'GANHO', 'ATENDIMENTO');
    await screen.findByRole('heading', { name: /Mover para trás\?/ });
    expect(await statusDoLead('demo-lead-08')).toBe('GANHO');
    await user.click(screen.getByRole('button', { name: 'Sim, mover' }));
    await waitFor(async () => expect(await statusDoLead('demo-lead-08')).toBe('ATENDIMENTO'));
  });

  it('[C22] depois de criar, editar, apagar ou mover um lead, recarregar a página mostra a mudança', async () => {
    const user = userEvent.setup();
    abrir();
    await quadroPronto();

    await criarLeadPelaTela(user, 'Maria Teste');
    const ficha = await abrirFicha(user, 'Mariana Costa');
    await user.clear(within(ficha).getByLabelText('Nome'));
    await user.type(within(ficha).getByLabelText('Nome'), 'Mariana Editada');
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));
    await within(regiao('Novos Leads')).findByText('Mariana Editada');
    await excluirPelaFicha(user, 'Rafael Lima');
    await waitFor(() => expect(screen.queryByText('Rafael Lima')).not.toBeInTheDocument());
    await arrastar('demo-lead-03', 'NOVO', 'PERDIDO');
    await within(regiao('Perdido')).findByText('Beatriz Nogueira');

    cleanup();
    abrir();
    await screen.findByText('Mariana Editada');

    expect(within(regiao('Novos Leads')).getByText('Maria Teste')).toBeInTheDocument();
    expect(within(regiao('Novos Leads')).getByText('Mariana Editada')).toBeInTheDocument();
    expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument();
    expect(screen.queryByText('Rafael Lima')).not.toBeInTheDocument();
    expect(within(regiao('Perdido')).getByText('Beatriz Nogueira')).toBeInTheDocument();
  });
});
