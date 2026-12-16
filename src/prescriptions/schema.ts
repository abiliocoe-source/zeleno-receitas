import { z } from "zod";

// Dados que a IA extrai da receita. NÃO existe campo de status: quem decide o status é o banco
// (PENDING_REVIEW) e a aprovação humana. strictObject recusa qualquer campo a mais, inclusive "status".
const dataIso = z.iso.date();

const Componente = z.strictObject({
  name: z.string().min(1),
  amount: z.strictObject({ value: z.number().positive(), unit: z.string().min(1) }),
  qsp: z.boolean(), // "q.s.p." = quantidade suficiente para; não é um ingrediente comum
});

const Formula = z.strictObject({
  name: z.string().min(1),
  route: z.enum(["oral", "topical", "other"]),
  quantity: z.string().min(1), // como escrito na receita ("60 cápsulas", "100 mL")
  components: z.array(Componente).min(1),
  posology: z.string().min(1),
});

export const ExtractedPrescription = z.strictObject({
  prescriber: z.strictObject({
    name: z.string().min(1),
    crm: z.strictObject({ uf: z.string().length(2), number: z.string().min(1) }),
    rqe: z.string().min(1).optional(),
    specialty: z.string().min(1).optional(),
  }),
  patient: z.strictObject({
    name: z.string().min(1),
    cpf: z.string().min(1),
    birthDate: dataIso,
  }),
  issuedAt: dataIso,
  formulas: z.array(Formula).min(1),
  pharmacistNotes: z.string().min(1).optional(),
});

export type ExtractedPrescriptionData = z.infer<typeof ExtractedPrescription>;
