import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/services/api';

// spec crm-demonstracao, S1: o adaptador local da instância `api` responde sob /demo, e só sob /demo.
// "agora" nos testes de relógio: fuso de Brasília (vitest.config.ts: TZ America/Sao_Paulo).

const original = axios.defaults.adapter;
const padrao = vi.fn(async (config: unknown) => ({
  data: { origem: 'rede' },
  status: 200,
  statusText: 'OK',
  headers: {},
  config,
}));

function irPara(caminho: string) {
  window.history.pushState({}, '', caminho);
}

const ETAPAS = ['NOVO', 'ATENDIMENTO', 'AGENDADO', 'GANHO', 'PERDIDO'] as const;

async function leadsDa(status: string) {
  const resposta = await api.get(`/leads?status=${status}`);
  return resposta.data as Array<Record<string, any>>;
}

async function todosOsLeads() {
  const porEtapa = await Promise.all(ETAPAS.map(leadsDa));
  return porEtapa.flat();
}

const dia = (data: Date) =>
  `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;

beforeEach(() => {
  window.localStorage.clear();
  padrao.mockClear();
  axios.defaults.adapter = padrao as never;
  irPara('/demo');
});

afterEach(() => {
  vi.useRealTimers();
  axios.defaults.adapter = original;
});

describe('adaptador local da demo', () => {
  it('[C3] na primeira visita há 10 leads de exemplo: 3 em Novos Leads, 2 em Em Atendimento, 2 em Agendados, 2 em Ganho e 1 em Perdido', async () => {
    const quantidades = await Promise.all(ETAPAS.map(async (etapa) => (await leadsDa(etapa)).length));

    expect(quantidades).toEqual([3, 2, 2, 2, 1]);
    expect((await todosOsLeads()).length).toBe(10);
  });

  it('[C4] os 2 leads de Agendados são um hoje e um amanhã, os dois depois de agora, com o relógio às 10:00 e às 22:00', async () => {
    for (const relogio of ['2026-12-09T10:00:00-03:00', '2026-12-09T22:00:00-03:00']) {
      window.localStorage.clear();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(relogio));
      const agora = new Date();
      const amanha = new Date(agora);
      amanha.setDate(amanha.getDate() + 1);

      const agendados = await leadsDa('AGENDADO');
      const datas = agendados.map((lead) => new Date(lead.agendado_em));

      expect(agendados.length, relogio).toBe(2);
      expect(datas.every((data) => data.getTime() > agora.getTime()), relogio).toBe(true);
      expect(datas.map(dia).sort(), relogio).toEqual([dia(agora), dia(amanha)]);
      vi.useRealTimers();
    }
  });

  it('[C5] os 2 leads de Ganho têm venda com data no mês corrente, com o relógio no dia 1, no dia 15 e no último dia do mês', async () => {
    for (const relogio of ['2026-12-01T12:00:00-03:00', '2026-12-15T12:00:00-03:00', '2026-12-31T12:00:00-03:00']) {
      window.localStorage.clear();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(relogio));

      const ganhos = await leadsDa('GANHO');
      const vendas = ganhos.map((lead) => lead.sales as Array<{ data: string }>);
      const doMes = (await api.get('/leads?view=sales&month=2026-12')).data as unknown[];

      expect(ganhos.length, relogio).toBe(2);
      expect(vendas.every((lista) => lista.length >= 1), relogio).toBe(true);
      expect(vendas.flat().every((venda) => venda.data.startsWith('2026-12-')), relogio).toBe(true);
      expect(doMes.length, relogio).toBe(vendas.flat().length);
      vi.useRealTimers();
    }
  });

  it('devolve só a empresa da demonstração a quem lê as empresas por /me/tenants ou /admin/tenants', async () => {
    const minhas = (await api.get('/me/tenants?service=crm')).data;
    const todas = (await api.get('/admin/tenants')).data;

    expect(minhas).toEqual([{ id: 'demo-empresa', nome_negocio: 'Clínica Exemplo' }]);
    expect(todas).toEqual(minhas);
    expect(padrao).not.toHaveBeenCalled();
  });

  it('[C9] sob /demo, GET /rota-que-nao-existe e POST /admin/tenants são rejeitadas e o adaptador padrão não é chamado', async () => {
    // A recusa é a da própria demo (rota sem resposta local), não um erro de rede qualquer.
    await expect(api.get('/rota-que-nao-existe')).rejects.toMatchObject({
      code: 'ERR_DEMO_SEM_ROTA',
      message: expect.stringContaining('GET /rota-que-nao-existe'),
    });
    await expect(api.post('/admin/tenants', { nome_negocio: 'Outra' })).rejects.toMatchObject({
      code: 'ERR_DEMO_SEM_ROTA',
      message: expect.stringContaining('POST /admin/tenants'),
    });

    expect(padrao).not.toHaveBeenCalled();
  });

  it('[C10] o adaptador escolhe o destino a cada chamada pelo pathname: /demo, /demo/ e /demo/configuracoes vão ao módulo local; /demonstracao, /kanban e / vão ao padrão', async () => {
    const locais = ['/demo', '/demo/', '/demo/configuracoes'];
    const da_rede = ['/demonstracao', '/kanban', '/'];

    for (const caminho of locais) {
      irPara(caminho);
      const resposta = await api.get('/crm/origens');
      expect(resposta.data.itens, caminho).toEqual(['Indicação', 'WhatsApp', 'Instagram', 'Facebook', 'Outro']);
      expect(padrao, caminho).not.toHaveBeenCalled();
    }

    for (const caminho of da_rede) {
      padrao.mockClear();
      irPara(caminho);
      const resposta = await api.get('/crm/origens');
      expect(resposta.data, caminho).toEqual({ origem: 'rede' });
      expect(padrao, caminho).toHaveBeenCalledTimes(1);
    }
  });

  it('[C12] na mesma carga, a chamada em /demo é respondida pelo módulo local e, depois de pushState para /kanban, a seguinte vai ao padrão e devolve o corpo da rede, sem lead da demo', async () => {
    irPara('/demo');
    const local = await api.get('/leads?status=NOVO');
    expect(local.data.length).toBe(3);
    expect(padrao).not.toHaveBeenCalled();

    irPara('/kanban');
    const rede = await api.get('/leads?status=NOVO');

    expect(padrao).toHaveBeenCalledTimes(1);
    const config = padrao.mock.calls[0][0] as { url: string; baseURL?: string };
    expect(config.url).toBe('/leads?status=NOVO');
    expect(config.baseURL).toBe(api.defaults.baseURL);
    expect(rede.data).toEqual({ origem: 'rede' });
    expect(JSON.stringify(rede.data)).not.toContain('Mariana');
  });

  it('[C18] POST /leads com nome de 1 letra, telefone fora de 10 a 11 dígitos, e-mail mal formado ou CPF inválido é rejeitado com 400 e a contagem de leads fica igual', async () => {
    const valido = { nome: 'Maria Teste', telefone: '(11) 98888-7766', origem: 'Indicação' };
    const invalidos = [
      { ...valido, nome: 'M' },
      { ...valido, telefone: '(11) 9888-77' },
      { ...valido, email: 'a@' },
      { ...valido, cpf: '111.111.111-11' },
    ];

    for (const corpo of invalidos) {
      const rejeicao = await api.post('/leads', corpo).then(
        () => null,
        (erro) => erro,
      );
      expect(rejeicao?.response?.status, JSON.stringify(corpo)).toBe(400);
    }
    expect((await todosOsLeads()).length).toBe(10);

    // controle: o CPF e o corpo válidos são aceitos (a regra não recusa tudo)
    const criado = await api.post('/leads', { ...valido, cpf: '529.982.247-25' });
    expect(criado.status).toBe(201);
    expect(criado.data.nome).toBe('Maria Teste');
    expect((await todosOsLeads()).length).toBe(11);
  });

  // A ficha com histórico não tem campo de anotações (AC S1.8): elas se gravam pela rota do lead,
  // e a edição da ficha, que não as envia, as deixa como estão.
  it('[C19] PATCH /leads/{id} com anotacoes grava o texto, sem anotacoes o mantém e com texto vazio o apaga', async () => {
    const lerAnotacoes = async () => (await todosOsLeads()).find((lead) => lead.id === 'demo-lead-01')?.anotacoes;
    const antes = await lerAnotacoes();
    expect(antes).not.toBe('Prefere contato à tarde');

    await api.patch('/leads/demo-lead-01', { nome: 'Mariana Costa', telefone: '(11) 97777-6655', anotacoes: 'Prefere contato à tarde' });
    expect(await lerAnotacoes()).toBe('Prefere contato à tarde');

    // o corpo que a ficha envia: sem a chave anotacoes
    await api.patch('/leads/demo-lead-01', { nome: 'Mariana Editada', telefone: '(11) 97777-6655' });
    expect(await lerAnotacoes()).toBe('Prefere contato à tarde');
    expect((await todosOsLeads()).find((lead) => lead.id === 'demo-lead-01')?.nome).toBe('Mariana Editada');

    await api.patch('/leads/demo-lead-01', { nome: 'Mariana Editada', telefone: '(11) 97777-6655', anotacoes: '' });
    expect(await lerAnotacoes()).toBe('');
  });
});
