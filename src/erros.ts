// Erro de negócio com resposta controlada: status, código e mensagem FIXOS (nunca eco do que o
// cliente enviou). O tratador de erros devolve a mensagem e a lista de campos; o log leva só o code.
export class ErroDeNegocio extends Error {
  readonly status: number;
  readonly code: string;
  readonly campos: string[] | undefined;

  constructor(status: number, code: string, message: string, campos?: string[]) {
    super(message);
    this.name = "ErroDeNegocio";
    this.status = status;
    this.code = code;
    this.campos = campos;
  }
}
