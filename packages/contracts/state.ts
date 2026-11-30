import type { SessionState } from './index';
export function isSessionBusy(state: SessionState): boolean { return state === 'executando' || state === 'aguardando_aprovacao'; }
