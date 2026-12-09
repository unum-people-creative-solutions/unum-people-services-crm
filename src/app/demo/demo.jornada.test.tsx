import axios from 'axios';
import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthGuard from '@/components/AuthGuard';
import { LeadService } from '@/services/api';
import * as rotas from '@/demo/rotas';
import DemoLayout from '@/app/demo/layout';
import ConfiguracoesDaDemo from '@/app/demo/configuracoes/page';
import { desinstalarRede, esconderPagina, instalarRede } from '@/test/jornadaDaDemo';
import {
  abrirAbaDeConfiguracoes,
  abrirConfiguracoes,
  abrirFicha,
  abrirNovoLead,
  abrirQuadro,
  arrastar,
  beaconsNoClique,
  cartaoDe,
  clicarEmConhecerOsPlanos,
  criarAtividade,
  criarLead,
  dnd,
  encerrarJornada,
  eventosEnviados,
  esvaziarBeaconsNoClique,
  fecharFicha,
  faixa,
  ligarRede,
  montarConfiguracoes,
  nav,
  prepararJornada,
  rede,
  regiao,
  registrarHistorico,
  registrarVenda,
  salvarFunilComProposta,
  so,
  zerar,
  type Usuario,
} from '@/test/jornadaDaDemoTela';

// plano crm-demonstracao-jornada, S1: cada gesto da demo vira um evento, e nada digitado sai.
// Os testes montam as páginas reais sob /demo (como demo.planos.test.tsx) e não mocam @/services/api.
// Este arquivo tem os gestos e a sessão completa; as exceções (desligada, flag pendente, falhas,
// fora da demo) estão em demo.jornada.excecoes.test.tsx. Os helpers estão em src/test.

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

describe('jornada da demo: cada gesto emite o seu evento', () => {
  it('[C13] criar um lead pelo Novo Lead Manual emite um crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', origem: 'Indicação' });
    expect(await eventosEnviados()).toEqual([so('crm_demo_lead_criado')]);
  });

  it('[C14] mover um card de Novos Leads para Em Atendimento emite um crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'ATENDIMENTO');
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido')]);
  });

  it('[C15] abrir a ficha pelo botão Editar lead emite um crm_demo_ficha_aberta', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirFicha(user, 'Mariana Costa');
    expect(await eventosEnviados()).toEqual([so('crm_demo_ficha_aberta')]);
  });

  it('[C16] registrar uma venda de R$ 100,00 pela Nova Venda emite um crm_demo_venda_registrada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await registrarVenda(user, 'Mariana', '10000');
    expect(await eventosEnviados()).toEqual([so('crm_demo_venda_registrada')]);
  });

  it('[C17] registrar um item de nota no histórico da ficha emite um crm_demo_historico_registrado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await registrarHistorico(user, ficha, 'Pediu o orçamento');
    expect(await eventosEnviados()).toEqual([so('crm_demo_historico_registrado')]);
  });

  it('[C18] criar uma atividade do tipo ligar emite um crm_demo_atividade_criada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await criarAtividade(user, ficha, 'ligar', 'Retornar a ligação');
    expect(await eventosEnviados()).toEqual([so('crm_demo_atividade_criada')]);
  });

  it('[C19] agendar uma consulta na ficha emite um crm_demo_agendado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await criarAtividade(user, ficha, 'consulta', 'Primeira consulta');
    expect(await eventosEnviados()).toEqual([so('crm_demo_agendado')]);
  });

  it('[C45] registrar uma venda pela aba Vendas da ficha emite um crm_demo_venda_registrada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await user.click(within(ficha).getByRole('tab', { name: 'Vendas' }));
    const formulario = within(ficha).getByRole('form', { name: 'Nova venda' });
    await user.type(within(formulario).getByLabelText('Valor'), '100');
    fireEvent.change(within(formulario).getByLabelText('Data'), { target: { value: '2026-12-15' } });
    await user.click(within(formulario).getByRole('button', { name: 'Registrar venda' }));
    // A ficha não relê as vendas ao registrar: o teste espera a gravação assentar.
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 50));
    });
    expect(await eventosEnviados()).toEqual([so('crm_demo_venda_registrada')]);
  });

  it('[C46] arrastar para Agendados e registrar a consulta pedida emite crm_demo_card_movido e crm_demo_agendado, um de cada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'AGENDADO');
    const modal = await screen.findByRole('dialog', { name: 'Nova atividade' });
    const campo = within(modal).getByLabelText('Descrição');
    await user.clear(campo);
    await user.type(campo, 'Primeira consulta');
    fireEvent.change(within(modal).getByLabelText('Data'), { target: { value: '2026-12-11' } });
    fireEvent.change(within(modal).getByLabelText('Hora'), { target: { value: '14:00' } });
    await user.click(within(modal).getByRole('button', { name: 'Registrar atividade' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Nova atividade' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido'), so('crm_demo_agendado')]);
  });

  it('[C47] arrastar para Ganho e registrar a venda pedida emite crm_demo_card_movido e crm_demo_venda_registrada, um de cada', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-02', 'NOVO', 'GANHO');
    const ficha = await screen.findByRole('dialog', { name: 'Ficha do lead' });
    const formulario = await within(ficha).findByRole('form', { name: 'Nova venda' });
    await user.type(within(formulario).getByLabelText('Valor'), '100');
    fireEvent.change(within(formulario).getByLabelText('Data'), { target: { value: '2026-12-15' } });
    await user.click(within(formulario).getByRole('button', { name: 'Registrar venda' }));
    await waitFor(() => expect(within(regiao('Ganho (Conversão)')).getByText('Rafael Lima')).toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([so('crm_demo_card_movido'), so('crm_demo_venda_registrada')]);
  });

  it('[C20] salvar o funil com a etapa Proposta emite um crm_demo_funil_salvo', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await salvarFunilComProposta(user);
    expect(await eventosEnviados()).toEqual([so('crm_demo_funil_salvo')]);
  });

  it('[C21] chegar em /demo/configuracoes emite um crm_demo_integracao_aberta: a aba Google Ads já chega aberta', async () => {
    montarConfiguracoes();
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    expect((await rede.eventos()).map(({ nome, caminho }) => ({ nome, caminho }))).toEqual([so('crm_demo_aberta'), so('crm_demo_integracao_aberta')]);
  });

  it('[C21] trocar para a Google Agenda e voltar à Google Ads emite um crm_demo_integracao_aberta por troca, 2 no total', async () => {
    const user = userEvent.setup();
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_integracao_aberta')]);
  });

  it('[C21] clicar na aba que já está aberta não emite crm_demo_integracao_aberta, nem na que chegou aberta nem na que o visitante abriu', async () => {
    const user = userEvent.setup();
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    await abrirAbaDeConfiguracoes(user, 'Google Ads');
    expect(await eventosEnviados()).toEqual([]);
    rede.limpar();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta')]);
  });

  it('[C48] confirmar Recomeçar com a Google Ads aberta não emite crm_demo_integracao_aberta: a aba só foi desenhada de novo', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    expect(await eventosEnviados()).toEqual([so('crm_demo_recomecada')]);
  });

  it('[C48] confirmar Recomeçar com a Google Agenda aberta não emite crm_demo_integracao_aberta pela Google Ads que volta', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await screen.findByRole('tab', { name: /Google Ads/ })).toHaveAttribute('aria-selected', 'true');
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_recomecada')]);
  });

  it('[C48] a gravação vinda de outra aba do navegador, que remonta as telas, não emite crm_demo_integracao_aberta', async () => {
    await abrirConfiguracoes();
    const antes = screen.getByRole('tablist', { name: 'Configurações' });
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    await waitFor(() => expect(screen.getByRole('tablist', { name: 'Configurações' })).not.toBe(antes));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C49] sair de /demo/configuracoes e voltar emite um crm_demo_integracao_aberta por chegada, 2 no total', async () => {
    const tela = await abrirConfiguracoes();
    const com = (filho: ReactNode) => (
      <AuthGuard>
        <DemoLayout>{filho}</DemoLayout>
      </AuthGuard>
    );
    tela.rerender(com(<p>fora das configurações</p>));
    await screen.findByText('fora das configurações');
    tela.rerender(com(<ConfiguracoesDaDemo />));
    await screen.findByRole('tablist', { name: 'Configurações' });
    expect(await eventosEnviados()).toEqual([so('crm_demo_integracao_aberta')]);
  });

  it('[C49] sob StrictMode (efeitos montados duas vezes) chegar em /demo/configuracoes emite um só crm_demo_integracao_aberta', async () => {
    nav.pathname = '/demo/configuracoes';
    window.history.pushState({}, '', '/demo/configuracoes');
    render(
      <StrictMode>
        <AuthGuard>
          <DemoLayout>
            <ConfiguracoesDaDemo />
          </DemoLayout>
        </AuthGuard>
      </StrictMode>,
    );
    await screen.findByRole('tablist', { name: 'Configurações' });
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    expect((await rede.nomes()).filter((nome) => nome === 'crm_demo_integracao_aberta')).toEqual(['crm_demo_integracao_aberta']);
  });

  it('[C22] confirmar Recomeçar demonstração emite um crm_demo_recomecada', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await eventosEnviados()).toEqual([so('crm_demo_recomecada')]);
  });

  it('[C22] cancelar o Recomeçar demonstração não emite nenhum evento', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    expect(await eventosEnviados()).toEqual([]);
  });

  const LUGARES = [
    ['a faixa em /demo', async (user: Usuario) => { await abrirQuadro(); return faixa(); }],
    ['a faixa em /demo/configuracoes', async (user: Usuario) => { await abrirConfiguracoes(); return faixa(); }],
    ['a aba Google Agenda', async (user: Usuario) => { await abrirConfiguracoes(); await abrirAbaDeConfiguracoes(user, 'Google Agenda'); return screen.getByRole('tabpanel'); }],
    ['a aba Google Ads', async (user: Usuario) => { await abrirConfiguracoes(); await abrirAbaDeConfiguracoes(user, 'Google Ads'); return screen.getByRole('tabpanel'); }],
  ] as const;

  it.each(LUGARES)('[C23] "Conhecer os planos" em %s emite um crm_demo_planos', async (_lugar, preparar) => {
    const user = userEvent.setup();
    const dentro = await preparar(user);
    rede.limpar();
    await clicarEmConhecerOsPlanos(user, dentro);
    const planos = (await eventosEnviados()).filter((evento) => evento.nome === 'crm_demo_planos');
    expect(planos).toEqual([so('crm_demo_planos')]);
  });

  it.each(LUGARES)('[C36] o lote com crm_demo_planos de %s já saiu quando o clique chega ao window', async (_lugar, preparar) => {
    const user = userEvent.setup();
    const dentro = await preparar(user);
    rede.limpar();
    esvaziarBeaconsNoClique();
    await clicarEmConhecerOsPlanos(user, dentro);
    expect(beaconsNoClique).toEqual([1]);
    const [, blob] = rede.beacon.mock.calls[0] as [string, Blob];
    expect(JSON.parse(await blob.text()).eventos.map((e: { nome: string }) => e.nome)).toContain('crm_demo_planos');
  });

  it('[C24] editar os dados de um lead pela ficha não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    const nome = within(ficha).getByLabelText('Nome');
    await user.clear(nome);
    await user.type(nome, 'Mariana Costa Souza');
    await user.click(within(ficha).getByRole('button', { name: 'Salvar Alterações' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());
    await screen.findByText('Mariana Costa Souza');
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] apagar um lead não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Mariana Costa');
    zerar();
    await user.click(within(ficha).getByRole('button', { name: 'Excluir lead' }));
    await user.type(await screen.findByPlaceholderText('Digite excluir'), 'excluir');
    await user.click(screen.getByRole('button', { name: 'Sim, excluir permanentemente' }));
    await waitFor(() => expect(screen.queryByText('Mariana Costa')).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] adiar um lead não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await user.click(within(cartaoDe('Rafael Lima')).getByRole('button', { name: 'Adiar' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Adiar lead' });
    await user.click(within(dialogo).getByRole('button', { name: 'Amanhã' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adiar lead' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] concluir uma atividade não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    const ficha = await abrirFicha(user, 'Paulo Henrique Souza');
    await user.click(within(ficha).getByRole('tab', { name: 'Atividades' }));
    const atividade = await within(ficha).findByRole('article', { name: /Consulta/ });
    zerar();
    await user.click(within(atividade).getByRole('button', { name: 'Concluir' }));
    await waitFor(() => expect(within(ficha).getByRole('article', { name: /Consulta/ })).toHaveTextContent('Status — Feita'));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] salvar a lista de origens não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.click(await screen.findByRole('button', { name: 'Editar origens' }));
    const dialogo = await screen.findByRole('dialog', { name: 'Origens' });
    await user.type(within(dialogo).getByLabelText('Nova origem'), 'Feira');
    await user.click(within(dialogo).getByRole('button', { name: 'Adicionar' }));
    await user.click(within(dialogo).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Origens' })).not.toBeInTheDocument());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C24] trocar o filtro do quadro para Hoje não emite evento', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    await user.click(await screen.findByRole('button', { name: 'Hoje' }));
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] soltar o card na mesma coluna de onde saiu não emite crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-01', 'NOVO', 'NOVO', [0, 1]);
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] arrastar um card para Ganho e cancelar a pergunta da venda não emite crm_demo_card_movido', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await arrastar('demo-lead-02', 'NOVO', 'GANHO');
    await screen.findByRole('dialog', { name: 'Ficha do lead' });
    await fecharFicha(user);
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] criar um lead com nome de 1 letra, recusado, não emite crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'M');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    fireEvent.submit(screen.getByRole('button', { name: /Criar Lead/i }).closest('form') as HTMLFormElement);
    expect(await screen.findByText('Nome deve ter pelo menos 2 caracteres')).toBeInTheDocument();
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C25] criar um lead que a API recusa com 400 não emite crm_demo_lead_criado', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.spyOn(LeadService, 'create').mockRejectedValue({ response: { status: 400, data: { error: 'invalido' } } });
    await abrirQuadro();
    await abrirNovoLead(user);
    await user.type(screen.getByLabelText(/Nome/i), 'Maria Teste');
    await user.type(screen.getByLabelText(/WhatsApp/i), '11988887766');
    await user.click(screen.getByRole('button', { name: /Criar Lead/i }));
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    expect(await eventosEnviados()).toEqual([]);
  });

  it('[C26] em /demo/configuracoes os eventos saem com caminho /demo', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await abrirConfiguracoes();
    await abrirAbaDeConfiguracoes(user, 'Google Agenda');
    await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
    await clicarEmConhecerOsPlanos(user, faixa());
    const eventos = await eventosEnviados();
    expect(eventos).toEqual([so('crm_demo_integracao_aberta'), so('crm_demo_recomecada'), so('crm_demo_planos')]);
    expect(eventos.map((e) => e.caminho)).not.toContain('/demo/configuracoes');
  });
});

// As 9 coisas que o visitante digita, nas formas em que podem aparecer num pedido.
const DIGITADOS = {
  nome: ['Maria Teste'],
  telefone: ['(11) 98888-7766', '11988887766'],
  email: ['maria.teste@exemplo.com'],
  cpf: ['529.982.247-25', '52998224725'],
  valor: ['7777,77', '7.777,77', '777777', '7777.77'],
  anotacao: ['anotacao-sigilosa'],
  historico: ['historico-sigiloso'],
  atividade: ['atividade-sigilosa'],
  etapa: ['Proposta'],
} as const;

const OS_12 = [
  'crm_demo_aberta',
  'crm_demo_lead_criado',
  'crm_demo_card_movido',
  'crm_demo_ficha_aberta',
  'crm_demo_venda_registrada',
  'crm_demo_historico_registrado',
  'crm_demo_atividade_criada',
  'crm_demo_agendado',
  'crm_demo_funil_salvo',
  'crm_demo_integracao_aberta',
  'crm_demo_recomecada',
  'crm_demo_planos',
];

// Os 12 gestos, com os 9 valores digitados. Termina em /demo/configuracoes, como o visitante.
async function sessaoDeGestos(user: Usuario) {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await abrirQuadro();
  await criarLead(user, { nome: 'Maria Teste', telefone: '11988887766', email: 'maria.teste@exemplo.com', cpf: '52998224725', origem: 'Indicação' });
  await arrastar('demo-lead-02', 'NOVO', 'ATENDIMENTO');
  await fecharFicha(user);

  const dados = await abrirFicha(user, 'Mariana Costa');
  await user.type(within(dados).getByLabelText('Anotações'), 'anotacao-sigilosa');
  await user.click(within(dados).getByRole('button', { name: 'Salvar Alterações' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ficha do lead' })).not.toBeInTheDocument());

  const ficha = await abrirFicha(user, 'Mariana Costa');
  await registrarHistorico(user, ficha, 'historico-sigiloso');
  await criarAtividade(user, ficha, 'ligar', 'atividade-sigilosa');
  await criarAtividade(user, ficha, 'consulta', 'atividade-sigilosa');
  await fecharFicha(user);

  await registrarVenda(user, 'José', '777777');
  await salvarFunilComProposta(user);

  cleanup();
  await abrirConfiguracoes(false);
  await abrirAbaDeConfiguracoes(user, 'Google Agenda');
  await user.click(screen.getByRole('button', { name: 'Recomeçar demonstração' }));
  await abrirAbaDeConfiguracoes(user, 'Google Ads');
  await clicarEmConhecerOsPlanos(user, screen.getByRole('tabpanel'));
  esconderPagina();
}

describe('jornada da demo: sessão completa', () => {
  it('[C30] nenhum dos 9 valores digitados vai na URL, nos cabeçalhos ou no corpo, e cada evento tem só nome, caminho e em', async () => {
    const user = userEvent.setup();
    // `abrirQuadro` apaga o que a rede guardou depois do lote da abertura: cada `limpar` guarda antes.
    const guardados: Array<{ url: string; cabecalhos: string; corpo: string }> = [];
    const leituras: Array<Promise<void>> = [];
    const guardarPedidos = () => {
      for (const pedido of rede.todosOsPedidos.splice(0)) {
        const corpo = pedido.init?.body;
        leituras.push(
          (async () => {
            guardados.push({
              url: pedido.url,
              cabecalhos: JSON.stringify(Object.fromEntries(new Headers(pedido.init?.headers))),
              corpo: corpo instanceof Blob ? await corpo.text() : String(corpo ?? ''),
            });
          })(),
        );
      }
    };
    const limparOriginal = rede.limpar;
    rede.limpar = () => {
      guardarPedidos();
      limparOriginal();
    };
    await sessaoDeGestos(user);
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    guardarPedidos();
    await Promise.all(leituras);
    const todos = guardados.filter((g) => g.url.endsWith('/public/jornada') || g.url.endsWith('/public/flags'));
    expect(todos.length).toBeGreaterThan(1);
    for (const valor of Object.values(DIGITADOS).flat()) {
      for (const g of todos) {
        expect(g.url, valor).not.toContain(valor);
        expect(g.cabecalhos, valor).not.toContain(valor);
        expect(g.corpo, valor).not.toContain(valor);
      }
    }
    const nomes = new Set<string>();
    for (const g of todos.filter((x) => x.url.endsWith('/public/jornada'))) {
      for (const evento of JSON.parse(g.corpo).eventos) {
        expect(Object.keys(evento).sort()).toEqual(['caminho', 'em', 'nome']);
        nomes.add(evento.nome);
      }
    }
    expect([...nomes].sort()).toEqual([...OS_12].sort());
  }, 90000);

  it('[C39] a flag e o lote só passam por fetch, e nunca pela instância api, pelo axios padrão, pelo XMLHttpRequest nem pela rota local', async () => {
    desinstalarRede();
    ligarRede(instalarRede({ beacon: 'ausente' }));
    const user = userEvent.setup();
    const axiosPadrao = vi.spyOn(axios, 'getAdapter');
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const local = vi.spyOn(rotas, 'responderRota');
    await sessaoDeGestos(user);
    await waitFor(() => expect(rede.envios.length).toBeGreaterThan(0));
    const urls = new Set(rede.historicoDeUrls);
    expect([...urls].sort()).toEqual(['https://api.teste/public/flags', 'https://api.teste/public/jornada']);
    expect(axiosPadrao).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalled();
    expect(local.mock.calls.filter(([, caminho]) => String(caminho).startsWith('/public/'))).toEqual([]);
  }, 90000);
});
