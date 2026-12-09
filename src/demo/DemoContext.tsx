"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { ACTIVE_TENANT_KEY } from "@/lib/activeTenant";

// Dentro de /demo as telas do CRM com login são as mesmas; este contexto só avisa o que muda
// ao redor delas (menu, sessão). Vem do layout da demo, e não do endereço, para o servidor e o
// navegador desenharem a mesma página.
const DemoContext = createContext(false);

export function useEmDemo(): boolean {
  return useContext(DemoContext);
}

export function DemoProvider({ children }: { children: ReactNode }) {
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

  return <DemoContext.Provider value={true}>{children}</DemoContext.Provider>;
}
