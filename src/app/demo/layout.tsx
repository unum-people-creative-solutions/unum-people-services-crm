import React from "react";
import { TenantProvider } from "@/contexts/TenantContext";
import { AcessosProvider } from "@/contexts/AcessosContext";
import { DemoProvider } from "@/demo/DemoContext";

// A demonstração do CRM: as telas do CRM com login, respondidas pelo módulo local (src/demo/).
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return (
    <DemoProvider>
      <TenantProvider>
        <AcessosProvider>{children}</AcessosProvider>
      </TenantProvider>
    </DemoProvider>
  );
}
