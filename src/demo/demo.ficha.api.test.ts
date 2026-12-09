import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '@/services/api';

// spec crm-demonstracao, S2: as rotas da ficha (histórico, atividades, adiar, agendar, vendas)
// que o módulo local responde sob /demo, com as regras e os erros da API.
// Relógio: só `Date` é falso; o fuso é o de Brasília (vitest.config.ts: TZ America/Sao_Paulo).

const original = axios.defaults.adapter;
const padrao = vi.fn(async (config: unknown) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config }));

const ETAPAS = ['NOVO', 'ATENDIMENTO', 'AGENDADO', 'GANHO', 'PERDIDO'] as const;
const MINUTO = 60 * 1000;
const DIA = 24 * 60 * MINUTO;

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

async function todosOsLeads() {
  const porEtapa = await Promise.all(ETAPAS.map(async (etapa) => (await api.get(`/leads?status=${etapa}`)).data as Array<Record<string, any>>));
  return porEtapa.flat();
}

async function rejeicao(chamada: Promise<unknown>) {
  return chamada.then(
    () => null,
    (erro) => erro as { response?: { status: number; data: Record<string, any> } },
  );
}

async function leadDeNovo() {
  return ((await api.get('/leads?status=NOVO')).data as Array<Record<string, any>>)[0];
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

describe('dados de exemplo da ficha', () => {
  it('[C25] exatamente 3 leads têm atividade aberta e uma delas está vencida e pendente, com o relógio em dois dias', async () => {
    for (const relogio of ['2026-12-09T10:00:00-03:00', '2026-12-15T22:00:00-03:00']) {
      window.localStorage.clear();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(relogio));
      const agora = Date.now();

      const comAtividades = await Promise.all(
        (await todosOsLeads()).map(async (lead) => ({
          id: lead.id as string,
          itens: ((await api.get(`/leads/${lead.id}/atividades`)).data.itens ?? []) as Array<{ situacao: string; vence_em: string }>,
        })),
      );
      const abertas = comAtividades.filter((lead) => lead.itens.some((item) => item.situacao === 'pendente'));
      const vencidas = comAtividades.flatMap((lead) => lead.itens).filter((item) => item.situacao === 'pendente' && Date.parse(item.vence_em) < agora);

      expect(abertas.length, relogio).toBe(3);
      expect(vencidas.length, relogio).toBe(1);
      vi.useRealTimers();
    }
  });
});

describe('agendar pela rota do lead', () => {
  it('[C30] PUT /leads/{id} com agendado_em um minuto antes, no mesmo minuto e 366 dias adiante é rejeitado com 400; um minuto adiante e 365 dias adiante é aceito', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const agora = Date.now();
    const lead = await leadDeNovo();

    const recusados = [agora - MINUTO, agora, agora + 366 * DIA];
    for (const horario of recusados) {
      const erro = await rejeicao(api.put(`/leads/${lead.id}`, { status: 'AGENDADO', agendado_em: iso(horario) }));
      expect(erro?.response?.status, iso(horario)).toBe(400);
      expect(erro?.response?.data.error, iso(horario)).toBe('agendado_em_fora_do_prazo');
    }
    const aindaNovo = ((await api.get('/leads?status=NOVO')).data as Array<{ id: string }>).some((item) => item.id === lead.id);
    expect(aindaNovo, 'o lead recusado continua em Novos Leads').toBe(true);

    for (const horario of [agora + MINUTO, agora + 365 * DIA]) {
      const resposta = await api.put(`/leads/${lead.id}`, { status: 'AGENDADO', agendado_em: iso(horario) });
      expect(resposta.status, iso(horario)).toBe(200);
      const agendado = ((await api.get('/leads?status=AGENDADO')).data as Array<{ id: string; agendado_em: string }>).find((item) => item.id === lead.id);
      expect(agendado?.agendado_em, iso(horario)).toBe(iso(horario));
    }
  });

  it('agendado_em sem status AGENDADO é recusado com 400 agendado_em_invalido e o horário é guardado até o minuto', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const lead = await leadDeNovo();

    const erro = await rejeicao(api.put(`/leads/${lead.id}`, { status: 'ATENDIMENTO', agendado_em: iso(Date.now() + DIA) }));
    expect(erro?.response?.status).toBe(400);
    expect(erro?.response?.data.error).toBe('agendado_em_invalido');

    await api.put(`/leads/${lead.id}`, { status: 'AGENDADO', agendado_em: '2026-12-10T17:30:45Z' });
    const agendado = ((await api.get('/leads?status=AGENDADO')).data as Array<{ id: string; agendado_em: string }>).find((item) => item.id === lead.id);
    expect(agendado?.agendado_em).toBe('2026-12-10T17:30:00Z');
  });
});

describe('adiar pela rota do lead', () => {
  it('[C32] POST /leads/{id}/adiar com um instante passado e com 366 dias adiante é rejeitado com 400, e com amanhã é aceito', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const agora = Date.now();
    const lead = await leadDeNovo();

    for (const horario of [agora - MINUTO, agora + 366 * DIA]) {
      const erro = await rejeicao(api.post(`/leads/${lead.id}/adiar`, { vence_em: iso(horario) }));
      expect(erro?.response?.status, iso(horario)).toBe(400);
      expect(erro?.response?.data, iso(horario)).toEqual({ error: 'adiar_invalido', motivo: 'data' });
    }

    const amanha = iso(agora + DIA);
    const criada = await api.post(`/leads/${lead.id}/adiar`, { vence_em: amanha, descricao: 'cliente viaja' });
    expect(criada.status).toBe(201);
    expect(criada.data).toMatchObject({ tipo: 'retomar', situacao: 'pendente', vence_em: amanha, descricao: 'cliente viaja', lembrar_antes_min: 0 });
  });

  it('adiar de novo troca a retomar pendente, e lead em Ganho não adia (409 adiar_indisponivel)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const agora = Date.now();
    const lead = await leadDeNovo();

    const primeira = (await api.post(`/leads/${lead.id}/adiar`, { vence_em: iso(agora + DIA) })).data;
    const segunda = (await api.post(`/leads/${lead.id}/adiar`, { vence_em: iso(agora + 2 * DIA) })).data;
    const itens = (await api.get(`/leads/${lead.id}/atividades`)).data.itens as Array<{ id: string; tipo: string; situacao: string }>;

    expect(itens.find((item) => item.id === primeira.id)?.situacao).toBe('cancelada');
    expect(itens.filter((item) => item.tipo === 'retomar' && item.situacao === 'pendente').map((item) => item.id)).toEqual([segunda.id]);

    const ganho = ((await api.get('/leads?status=GANHO')).data as Array<{ id: string }>)[0];
    const erro = await rejeicao(api.post(`/leads/${ganho.id}/adiar`, { vence_em: iso(agora + DIA) }));
    expect(erro?.response?.status).toBe(409);
    expect(erro?.response?.data.error).toBe('adiar_indisponivel');
  });
});

describe('histórico pela rota do lead', () => {
  it('cria no topo com o autor da demo, valida tipo, texto e data, edita e apaga', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const lead = await leadDeNovo();
    const base = `/leads/${lead.id}/interacoes`;

    const invalidas: Array<[Record<string, unknown>, string]> = [
      [{ tipo: 'sms', texto: 'oi' }, 'tipo'],
      [{ tipo: 'nota', texto: '   ' }, 'texto'],
      [{ tipo: 'nota', texto: 'x'.repeat(5001) }, 'texto'],
      [{ tipo: 'nota', texto: 'oi', ocorrida_em: 'ontem' }, 'data'],
      [{ tipo: 'nota', texto: 'oi', ocorrida_em: '2026-12-09T15:00:01Z' }, 'data'],
      [{ tipo: 'nota', texto: 'oi', ocorrida_em: '2025-12-09T14:59:59Z' }, 'data'],
    ];
    for (const [corpo, motivo] of invalidas) {
      const erro = await rejeicao(api.post(base, corpo));
      expect(erro?.response?.status, motivo).toBe(400);
      expect(erro?.response?.data, JSON.stringify(corpo).slice(0, 60)).toEqual({ error: 'interacao_invalida', motivo });
    }
    for (const limite of ['2026-12-09T15:00:00Z', '2025-12-09T15:00:00Z']) {
      expect((await api.post(base, { tipo: 'nota', texto: 'no limite', ocorrida_em: limite })).status, limite).toBe(201);
    }

    const antes = (await api.get(base)).data.itens.length;
    const criada = (await api.post(base, { tipo: 'ligacao', texto: '  Ligou  ' })).data;
    expect(criada).toMatchObject({ tipo: 'ligacao', texto: 'Ligou', ocorrida_em: '2026-12-09T15:00:00Z', autor_email: 'visitante@demo.unumpeople.com.br' });

    const lista = (await api.get(base)).data;
    expect(lista.itens.length).toBe(antes + 1);
    expect(lista.cursor).toBe('');
    expect(lista.itens[0].id).toBe(criada.id);

    const alterada = await api.patch(`${base}/${criada.id}`, { texto: 'Ligou de novo' });
    expect(alterada.data).toMatchObject({ id: criada.id, texto: 'Ligou de novo' });
    expect(alterada.data.editada_em).not.toBe('');

    expect((await api.delete(`${base}/${criada.id}`)).status).toBe(204);
    expect((await api.get(base)).data.itens.length).toBe(antes);
    const erro = await rejeicao(api.delete(`${base}/${criada.id}`));
    expect(erro?.response?.status).toBe(404);
    expect(erro?.response?.data.error).toBe('interacao_nao_encontrada');
    const semLead = await rejeicao(api.post('/leads/nao-existe/interacoes', { tipo: 'nota', texto: 'oi' }));
    expect(semLead?.response?.status).toBe(404);
    expect(semLead?.response?.data.error).toBe('lead_nao_encontrado');
  });
});

describe('atividades pela rota do lead', () => {
  it('valida tipo, descrição, data, duração e lembrete como a API, e cria, altera, conclui e cancela', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const agora = Date.now();
    const lead = await leadDeNovo();
    const base = `/leads/${lead.id}/atividades`;
    const valida = { tipo: 'ligar', descricao: 'Retornar', vence_em: iso(agora + DIA) };

    const invalidas: Array<[Record<string, unknown>, string]> = [
      [{ ...valida, tipo: 'visita' }, 'tipo'],
      [{ ...valida, descricao: 'x'.repeat(501) }, 'descricao'],
      [{ ...valida, vence_em: iso(agora - 61 * MINUTO) }, 'data'],
      [{ ...valida, vence_em: iso(agora + 366 * DIA) }, 'data'],
      [{ ...valida, vence_em: 'amanhã' }, 'data'],
      [{ ...valida, tipo: 'consulta' }, 'duracao'],
      [{ ...valida, tipo: 'consulta', duracao_min: 14 }, 'duracao'],
      [{ ...valida, tipo: 'consulta', duracao_min: 52 }, 'duracao'],
      [{ ...valida, lembrar_antes_min: 30 }, 'lembrete'],
    ];
    for (const [corpo, motivo] of invalidas) {
      const erro = await rejeicao(api.post(base, corpo));
      expect(erro?.response?.status, motivo).toBe(400);
      expect(erro?.response?.data, JSON.stringify(corpo).slice(0, 80)).toEqual({ error: 'atividade_invalida', motivo });
    }
    for (const limite of [iso(agora - 60 * MINUTO), iso(agora + 365 * DIA)]) {
      expect((await api.post(base, { ...valida, vence_em: limite })).status, limite).toBe(201);
    }

    const criada = (await api.post(base, { tipo: 'consulta', descricao: 'Avaliação', vence_em: iso(agora + DIA), duracao_min: 50, lembrar_antes_min: 15 })).data;
    expect(criada).toMatchObject({ tipo: 'consulta', descricao: 'Avaliação', situacao: 'pendente', duracao_min: 50, lembrar_antes_min: 15, criada_por: 'visitante@demo.unumpeople.com.br' });

    const alterada = (await api.post(`${base}/${criada.id}/alterar`, { tipo: 'consulta', descricao: 'Avaliação remarcada', vence_em: iso(agora + 2 * DIA), duracao_min: 60 })).data;
    expect(alterada).toMatchObject({ id: criada.id, descricao: 'Avaliação remarcada', vence_em: iso(agora + 2 * DIA), duracao_min: 60 });
    expect(alterada.lembrar_antes_min).toBeUndefined();

    expect((await api.post(`${base}/${criada.id}/concluir`)).data).toMatchObject({ id: criada.id, situacao: 'feita' });
    const outra = (await api.post(base, valida)).data;
    expect((await api.post(`${base}/${outra.id}/cancelar`)).data).toMatchObject({ id: outra.id, situacao: 'cancelada' });

    const jaFeita = await rejeicao(api.post(`${base}/${criada.id}/cancelar`));
    expect(jaFeita?.response?.status).toBe(409);
    expect(jaFeita?.response?.data.error).toBe('atividade_nao_pendente');
    const inexistente = await rejeicao(api.post(`${base}/nao-existe/concluir`));
    expect(inexistente?.response?.status).toBe(404);
    expect(inexistente?.response?.data.error).toBe('atividade_nao_encontrada');
  });
});

describe('vendas pela rota do lead', () => {
  it('POST /leads/{id}/sales soma ao mês da data da venda e só move o lead para Ganho sem sem_mover', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T15:00:00Z'));
    const [primeiro, segundo] = (await api.get('/leads?status=NOVO')).data as Array<{ id: string }>;
    const totalDe = async (mes: string) => ((await api.get(`/leads?view=sales&month=${mes}`)).data as Array<{ valor: number }>).reduce((soma, venda) => soma + venda.valor, 0);

    const antes = await totalDe('2026-12');
    const semMover = await api.post(`/leads/${primeiro.id}/sales`, { valor: 100, data: '2026-12-31', sem_mover: true });
    expect(semMover.status).toBe(201);
    expect(semMover.data).toEqual({ message: 'Sale added' });
    expect(await totalDe('2026-12')).toBe(antes + 100);
    expect(((await api.get('/leads?status=NOVO')).data as Array<{ id: string }>).some((lead) => lead.id === primeiro.id)).toBe(true);

    await api.post(`/leads/${segundo.id}/sales`, { valor: 50, data: '2027-01-01' });
    expect(await totalDe('2026-12')).toBe(antes + 100);
    expect(await totalDe('2027-01')).toBe(50);
    expect(((await api.get('/leads?status=GANHO')).data as Array<{ id: string }>).some((lead) => lead.id === segundo.id)).toBe(true);

    const erro = await rejeicao(api.post('/leads/nao-existe/sales', { valor: 1, data: '2026-12-01' }));
    expect(erro?.response?.status).toBe(404);
  });
});
