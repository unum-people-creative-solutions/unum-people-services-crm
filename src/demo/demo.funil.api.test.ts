import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api, { FunilService, OrigensService } from '@/services/api';

// spec crm-demonstracao, S3: as rotas do funil, das origens e da busca de cliente que o módulo
// local responde sob /demo, com as regras e os erros da API.

const original = axios.defaults.adapter;
const padrao = vi.fn(async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config }));

type Rejeicao = { response?: { status: number; data: Record<string, any> } } | null;

async function rejeicao(chamada: Promise<unknown>): Promise<Rejeicao> {
  return chamada.then(
    () => null,
    (erro) => erro as Rejeicao,
  );
}

const etapasDoFunil = async () => (await FunilService.ler()).etapas;
const comoPedido = (etapas: { id: string; nome: string }[]) => etapas.map(({ id, nome }) => ({ id, nome }));

function etapasNovas(quantidade: number, nomeDe: (i: number) => string = (i) => `Etapa ${i}`) {
  return Array.from({ length: quantidade }, (_, i) => ({ nome: nomeDe(i + 1) }));
}

beforeEach(() => {
  window.localStorage.clear();
  padrao.mockClear();
  axios.defaults.adapter = padrao as never;
  window.history.pushState({}, '', '/demo');
});

afterEach(() => {
  vi.useRealTimers();
  axios.defaults.adapter = original;
});

describe('funil da demonstração', () => {
  it('[C36] salvar com a etapa "Proposta" entre Em Atendimento e Agendados a põe nessa posição e GET devolve a versao seguinte', async () => {
    const antes = await FunilService.ler();
    expect(antes.versao).toBe(0);
    const [novo, atendimento, agendado, ganho, perdido] = antes.etapas;

    const salvo = await FunilService.salvar(antes.versao, [
      { id: novo.id, nome: novo.nome },
      { id: atendimento.id, nome: atendimento.nome },
      { nome: 'Proposta' },
      { id: agendado.id, nome: agendado.nome, acao: 'consulta', exigencia: 'opcional' },
      { id: ganho.id, nome: ganho.nome, acao: 'venda', exigencia: 'obrigatoria' },
      { id: perdido.id, nome: perdido.nome },
    ]);

    expect(salvo.versao).toBe(1);
    expect(salvo.etapas.map((etapa) => etapa.nome)).toEqual(['Novos Leads', 'Em Atendimento', 'Proposta', 'Agendados', 'Ganho (Conversão)', 'Perdido']);
    const proposta = salvo.etapas[2];
    expect(proposta).toMatchObject({ papel: 'comum', removivel: true, movivel: true });
    expect(proposta.id).toMatch(/^[A-Za-z0-9-]{6,}$/);
    expect(salvo.etapas.filter((etapa) => etapa.id === proposta.id)).toHaveLength(1);

    const lido = await FunilService.ler();
    expect(lido).toEqual(salvo);
    expect(lido.versao).toBe(1);
  });

  it('[C37] 11 etapas, nome repetido e nome de 31 caracteres são rejeitados com 400 funil_invalido e o motivo; 10 etapas e nome de 30 são aceitos', async () => {
    const atual = await FunilService.ler();
    // As 5 etapas de hoje ficam: todas têm leads, e remover etapa com leads é outra regra (C39).
    const [novo, atendimento, agendado, ganho, perdido] = atual.etapas.map(({ id, nome }) => ({ id, nome }));
    const comNovas = (novas: { nome: string }[]) => [novo, atendimento, agendado, ...novas, ganho, perdido];

    const onze = await rejeicao(FunilService.salvar(0, comNovas(etapasNovas(6))));
    expect(onze?.response?.status).toBe(400);
    expect(onze?.response?.data).toMatchObject({ error: 'funil_invalido', motivo: 'limite_de_etapas' });

    const repetido = await rejeicao(FunilService.salvar(0, comNovas([{ nome: 'Triagem' }, { nome: 'triagem' }])));
    expect(repetido?.response?.status).toBe(400);
    expect(repetido?.response?.data).toMatchObject({ error: 'funil_invalido', motivo: 'nome_repetido' });

    const longo = await rejeicao(FunilService.salvar(0, comNovas([{ nome: 'x'.repeat(31) }])));
    expect(longo?.response?.status).toBe(400);
    expect(longo?.response?.data).toMatchObject({ error: 'funil_invalido', motivo: 'nome_invalido' });

    const vazio = await rejeicao(FunilService.salvar(0, comNovas([{ nome: '   ' }])));
    expect(vazio?.response?.data).toMatchObject({ error: 'funil_invalido', motivo: 'nome_invalido' });

    // nada foi gravado pelas recusas
    expect((await FunilService.ler()).versao).toBe(0);

    // controles: o limite (10) e o nome de 30 caracteres são aceitos
    const dez = await FunilService.salvar(0, comNovas(etapasNovas(5)));
    expect(dez.etapas).toHaveLength(10);
    const trinta = await FunilService.salvar(1, comNovas([{ nome: 'y'.repeat(30) }]));
    expect(trinta.etapas.map((etapa) => etapa.nome)).toContain('y'.repeat(30));
  });

  it('[C39] remover etapa com leads é rejeitado com 409 etapa_com_leads e o id da etapa; remover etapa sem leads é aceito', async () => {
    const atual = await FunilService.ler();
    const semAtendimento = comoPedido(atual.etapas.filter((etapa) => etapa.id !== 'ATENDIMENTO'));

    const comLeads = await rejeicao(FunilService.salvar(0, semAtendimento));
    expect(comLeads?.response?.status).toBe(409);
    expect(comLeads?.response?.data).toMatchObject({ error: 'etapa_com_leads', etapas: ['ATENDIMENTO'] });
    expect((await etapasDoFunil()).map((etapa) => etapa.id)).toContain('ATENDIMENTO');

    // sem leads: tira os dois de Em Atendimento e a remoção passa
    const emAtendimento = (await api.get('/leads?status=ATENDIMENTO')).data as { id: string }[];
    expect(emAtendimento).toHaveLength(2);
    for (const lead of emAtendimento) await api.put(`/leads/${lead.id}`, { status: 'NOVO' });
    const removido = await FunilService.salvar(0, semAtendimento);
    expect(removido.etapas.map((etapa) => etapa.id)).not.toContain('ATENDIMENTO');
    expect(removido.versao).toBe(1);
  });

  it('[C40] PUT /crm/funil e PUT /crm/origens com versao diferente da gravada são rejeitados com 409 e não gravam nada', async () => {
    const funil = await FunilService.ler();
    const origens = await OrigensService.ler();

    const funilAntigo = await rejeicao(FunilService.salvar(funil.versao + 3, comoPedido(funil.etapas).map((e) => ({ ...e, nome: `${e.nome}!` }))));
    expect(funilAntigo?.response?.status).toBe(409);
    expect(funilAntigo?.response?.data).toMatchObject({ error: 'funil_mudou' });
    expect(await FunilService.ler()).toEqual(funil);

    const origensAntigas = await rejeicao(OrigensService.salvar(origens.versao + 3, [...origens.itens, 'Feira']));
    expect(origensAntigas?.response?.status).toBe(409);
    expect(await OrigensService.ler()).toEqual(origens);
  });
});

describe('origens da demonstração', () => {
  it('[C42] lista vazia, item repetido, 21 itens e nome de 31 caracteres são rejeitados com 400 origens_invalidas e o motivo; 20 itens e nome de 30 são aceitos', async () => {
    const origens = await OrigensService.ler();
    const itens = (n: number) => Array.from({ length: n }, (_, i) => `Origem ${i + 1}`);

    const casos: [string[], string][] = [
      [[], 'vazia'],
      [['Feira', 'feira'], 'duplicada'],
      [itens(21), 'limite'],
      [['x'.repeat(31)], 'nome_longo'],
    ];
    for (const [lista, motivo] of casos) {
      const recusa = await rejeicao(OrigensService.salvar(origens.versao, lista));
      expect(recusa?.response?.status, motivo).toBe(400);
      expect(recusa?.response?.data, motivo).toMatchObject({ error: 'origens_invalidas', motivo });
    }
    expect(await OrigensService.ler()).toEqual(origens);

    const vinte = await OrigensService.salvar(origens.versao, itens(20));
    expect(vinte.itens).toHaveLength(20);
    expect(vinte.versao).toBe(origens.versao + 1);
    const trinta = await OrigensService.salvar(vinte.versao, ['y'.repeat(30)]);
    expect(trinta.itens).toEqual(['y'.repeat(30)]);
  });
});

describe('busca de cliente da demonstração', () => {
  const nomesDe = (resultado: { nome: string }[]) => resultado.map((lead) => lead.nome);

  it('[C45] acha José por "jose", por "JOSÉ" e por e-mail, acha o telefone por "9988", nada para "j", e no máximo 10 por ordem de nome quando 12 batem', async () => {
    const jose = await api.get('/leads/search?q=jose');
    expect(nomesDe(jose.data)).toEqual(['José Almeida']);
    expect(jose.data[0]).toMatchObject({ id: expect.any(String), email: 'jose.almeida@exemplo.com.br' });

    expect(nomesDe((await api.get('/leads/search?q=JOSÉ')).data)).toEqual(['José Almeida']);
    expect(nomesDe((await api.get('/leads/search?q=JOSE.alme')).data)).toEqual(['José Almeida']);
    expect(nomesDe((await api.get('/leads/search?q=jose.almeida@EXEMPLO')).data)).toEqual(['José Almeida']);
    expect(nomesDe((await api.get('/leads/search?q=9988')).data)).toEqual(['José Almeida']);
    expect((await api.get('/leads/search?q=j')).data).toEqual([]);

    // 12 leads batem em "teste": criados fora de ordem, saem os 10 primeiros por nome
    for (let n = 12; n >= 1; n--) {
      const nome = `Teste ${String(n).padStart(2, '0')}`;
      await api.post('/leads', { nome, telefone: '(11) 98888-7766', origem: 'Indicação' });
    }
    const doze = await api.get('/leads/search?q=teste');
    expect(nomesDe(doze.data)).toEqual(Array.from({ length: 10 }, (_, i) => `Teste ${String(i + 1).padStart(2, '0')}`));
  });
});
