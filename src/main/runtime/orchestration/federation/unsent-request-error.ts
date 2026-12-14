import { OrchestrationError } from '../orchestration-error'

/** A call to a paired server that failed before its request left this Topo. */
export class UnsentRequestError extends OrchestrationError {}
