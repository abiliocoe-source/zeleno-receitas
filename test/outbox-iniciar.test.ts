import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { iniciarWorker } from "../src/outbox/worker.ts";
import { logEspiao } from "./fixtures/outbox.ts";

// Agendamento do worker, com timers falsos e sem banco. Toda rodada de dispatchOnce começa por uma
// consulta a tenant_ids(): o pool de mentira conta essas consultas (0 tenants = rodada vazia).
function poolContador(consulta: () => Promise<void> = async () => {}) {
  let rodadas = 0;
  const pool = {
    query: async () => {
      rodadas += 1;
      await consulta();
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  return { pool, rodadas: () => rodadas };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("worker na suíte de testes", () => {
  it("fica desligado: WORKER_ENABLED vale false", () => {
    expect(process.env.WORKER_ENABLED).toBe("false");
  });
});

describe("iniciarWorker", () => {
  it("não roda antes de 2 s, roda aos 2 s e de novo a cada 2 s", async () => {
    const p = poolContador();
    const parar = iniciarWorker(p.pool, logEspiao().log);

    await vi.advanceTimersByTimeAsync(1999);
    expect(p.rodadas()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.rodadas()).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.rodadas()).toBe(2);

    await parar();
  });

  it("parar() antes da primeira rodada impede que ela aconteça", async () => {
    const controle = poolContador();
    const p = poolContador();
    const pararControle = iniciarWorker(controle.pool, logEspiao().log);
    const parar = iniciarWorker(p.pool, logEspiao().log);

    await parar();
    await vi.advanceTimersByTimeAsync(2000);

    expect(p.rodadas()).toBe(0);
    expect(controle.rodadas()).toBe(1); // controle: o que não foi parado rodou no mesmo intervalo
    await pararControle();
  });

  it("parar() depois de uma rodada impede as seguintes", async () => {
    const p = poolContador();
    const parar = iniciarWorker(p.pool, logEspiao().log);
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.rodadas()).toBe(1);

    await parar();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(p.rodadas()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("não sobrepõe rodadas, e parar() espera a rodada em andamento terminar sem agendar outra", async () => {
    let soltar!: () => void;
    const trava = new Promise<void>((ok) => {
      soltar = ok;
    });
    const p = poolContador(() => trava);
    const parar = iniciarWorker(p.pool, logEspiao().log);

    await vi.advanceTimersByTimeAsync(2000);
    expect(p.rodadas()).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(p.rodadas()).toBe(1); // a primeira ainda não acabou: nenhuma outra começou

    let parou = false;
    const parada = parar().then(() => {
      parou = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(parou).toBe(false);

    soltar();
    await parada;
    expect(parou).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(p.rodadas()).toBe(1);
  });

  it("uma rodada que falha é logada sem o erro, e a seguinte acontece", async () => {
    let chamadas = 0;
    const p = poolContador(async () => {
      chamadas += 1;
      if (chamadas === 1) throw new Error("MENSAGEM_SECRETA_DA_RODADA");
    });
    const { log, linhas } = logEspiao();
    const parar = iniciarWorker(p.pool, log);

    await vi.advanceTimersByTimeAsync(2000);
    expect(linhas).toStrictEqual([{ nivel: "error", campos: {}, mensagem: "rodada do worker falhou" }]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.rodadas()).toBe(2);
    expect(linhas).toHaveLength(1);

    await parar();
  });
});
