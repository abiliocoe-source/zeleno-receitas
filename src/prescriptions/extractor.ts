// A IA fica atrás desta interface. extract devolve unknown de propósito: nada que venha da IA é
// confiável até passar pelo schema ExtractedPrescription.
export interface PrescriptionExtractor {
  extract(text: string): Promise<unknown>;
}

// O extrator não reconheceu a receita. A mensagem é fixa (nunca repete o texto recebido).
export class TextoNaoReconhecido extends Error {
  constructor() {
    super("Receita não reconhecida pelo extrator");
    this.name = "TextoNaoReconhecido";
  }
}

// Mock de desenvolvimento e de teste: reconhece a receita pelo CRM ("CRM-SP 000123") e devolve o
// JSON do catálogo. Texto sem CRM conhecido vira TextoNaoReconhecido.
export class MockExtractor implements PrescriptionExtractor {
  private readonly catalogo: ReadonlyMap<string, unknown>;

  // Chave do catálogo: "<UF>-<número do CRM>", ex.: "SP-000123".
  constructor(catalogo: ReadonlyMap<string, unknown>) {
    this.catalogo = catalogo;
  }

  async extract(text: string): Promise<unknown> {
    const m = /CRM[-\s/]*([A-Z]{2})\s*(\d+)/i.exec(text);
    const chave = m ? `${m[1]!.toUpperCase()}-${m[2]}` : undefined;
    const achado = chave === undefined ? undefined : this.catalogo.get(chave);
    if (achado === undefined) throw new TextoNaoReconhecido();
    return structuredClone(achado);
  }
}
