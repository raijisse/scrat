/** Refus du serveur : le statut HTTP sert à choisir le message montré (409 =
 *  données changées entre-temps, 400 = saisie refusée), le texte est la phrase
 *  française du serveur. Sans effet de bord : la démo l'importe aussi. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}
