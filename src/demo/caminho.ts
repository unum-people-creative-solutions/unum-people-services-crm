// A demonstração do CRM vive em /demo e abaixo dele (spec crm-demonstracao). A comparação
// é por segmento: /demonstracao e /demo-x não são a demo.
export function estaNaDemo(caminho: string | null | undefined): boolean {
  if (!caminho) return false;
  return caminho === "/demo" || caminho.startsWith("/demo/");
}
