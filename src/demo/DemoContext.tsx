"use client";

import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ACTIVE_TENANT_KEY } from "@/lib/activeTenant";
import { CHAVE_DA_DEMO, mudouAlemDoAcesso, recomecarDemo } from "./armazenamento";
import { FaixaDaDemo } from "./FaixaDaDemo";
import { JornadaDaDemo, marcarRemontagemDasTelas } from "./jornada";

// Dentro de /demo as telas do CRM com login são as mesmas; este contexto só avisa o que muda
// ao redor delas (menu, sessão). Vem do layout da demo, e não do endereço, para o servidor e o
// navegador desenharem a mesma página.
const DemoContext = createContext(false);

export function useEmDemo(): boolean {
  return useContext(DemoContext);
}

const RecomecarContext = createContext<() => void>(() => {});

export function useRecomecarDemo(): () => void {
  return useContext(RecomecarContext);
}

export function DemoProvider({ children }: { children: ReactNode }) {
  // Trocar a chave remonta as telas, que leem tudo de novo: serve ao Recomeçar e à gravação
  // vinda de outra aba.
  const [leitura, setLeitura] = useState(0);
  const recomecar = useCallback(() => {
    recomecarDemo();
    marcarRemontagemDasTelas(true);
    setLeitura((n) => n + 1);
  }, []);

  useEffect(() => {
    const aoGravarEmOutraAba = (evento: StorageEvent) => {
      if (evento.key === null || (evento.key === CHAVE_DA_DEMO && mudouAlemDoAcesso(evento))) {
        marcarRemontagemDasTelas(true);
        setLeitura((n) => n + 1);
      }
    };
    window.addEventListener("storage", aoGravarEmOutraAba);
    return () => window.removeEventListener("storage", aoGravarEmOutraAba);
  }, []);

  // As telas remontadas já rodaram os efeitos delas (os filhos vêm antes do pai): a remontagem acabou.
  useEffect(() => {
    marcarRemontagemDasTelas(false);
  }, [leitura]);

  // O TenantProvider grava a empresa da demo em sessionStorage "active-tenant". Ao sair de
  // /demo ela é devolvida ao que era, para o CRM com login não herdar a empresa da demo.
  const anterior = useRef<string | null | undefined>(undefined);
  if (anterior.current === undefined && typeof window !== "undefined") {
    anterior.current = window.sessionStorage.getItem(ACTIVE_TENANT_KEY);
  }

  useEffect(() => {
    return () => {
      if (anterior.current) window.sessionStorage.setItem(ACTIVE_TENANT_KEY, anterior.current);
      else window.sessionStorage.removeItem(ACTIVE_TENANT_KEY);
    };
  }, []);

  return (
    <DemoContext.Provider value={true}>
      <RecomecarContext.Provider value={recomecar}>
        <JornadaDaDemo />
        <FaixaDaDemo />
        <Fragment key={leitura}>{children}</Fragment>
      </RecomecarContext.Provider>
    </DemoContext.Provider>
  );
}
