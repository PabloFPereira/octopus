import type { Session } from '../contracts';
import type { NormalizedSignal } from './index';
import type { ProcessHandle, ProcessResult } from '../processes';

export interface AgentRunOptions {
  executable: string; session: Session; prompt: string;
  onSignal(signal: NormalizedSignal): void;
  onApproval(tool: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<boolean>;
  onExit(result: ProcessResult): void;
}
export type AgentRunner = (options: AgentRunOptions) => ProcessHandle;
