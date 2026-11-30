import { spawn } from 'node:child_process';
import path from 'node:path';
import { serverSchemas, type ListenerTarget } from '../contracts/servers';
import { windowsProcessInventory } from './windows-processes';

const script = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
try {
 $target=([Console]::In.ReadToEnd() | ConvertFrom-Json)
 ${windowsProcessInventory}
 $targetProcessId=[int]$target.pid
 $reason=Get-BlockReason $targetProcessId
 if($reason){throw $reason}
 $proc=$processes[$targetProcessId]
 if($proc.Name -cne [string]$target.processo -or $proc.CreationDate.ToUniversalTime().ToString('o') -cne [string]$target.inicio_timestamp){throw 'O processo mudou ou já encerrou. Atualize a lista e confira novamente.'}
 # Pin a native handle before checking identity again. Termination uses this
 # handle, never another lookup by a potentially reused PID.
 $instance=[System.Diagnostics.Process]::GetProcessById($targetProcessId)
 try {
  $handle=$instance.Handle
  $expected=[DateTimeOffset]::Parse([string]$target.inicio_timestamp).ToUnixTimeMilliseconds()
  $actual=([DateTimeOffset]$instance.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()
  if($actual -ne $expected){throw 'A identidade do processo mudou. Atualize a lista.'}
  $listeners=@(Get-NetTCPConnection -State Listen -OwningProcess $targetProcessId -ErrorAction SilentlyContinue)
  if(!($listeners | Where-Object { $_.LocalPort -eq [int]$target.porta })){throw 'O processo não está mais escutando nesta porta. Atualize a lista.'}
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class OctopusProcess { [DllImport("kernel32.dll", SetLastError=true)] [return: MarshalAs(UnmanagedType.Bool)] public static extern bool TerminateProcess(IntPtr handle, uint exitCode); }'
  if(![OctopusProcess]::TerminateProcess($handle,1)){throw 'O Windows recusou o encerramento do processo.'}
  if(!$instance.WaitForExit(5000)){throw 'O processo não confirmou o encerramento. Atualize a lista.'}
 } finally { if($instance){$instance.Dispose()} }
 ConvertTo-Json -Compress -InputObject @{ok=$true}
} catch { ConvertTo-Json -Compress -InputObject @{ok=$false;erro=$_.Exception.Message} }
`;

export async function terminateExternalListener(input: ListenerTarget): Promise<void> {
  const target = serverSchemas.encerrar.parse(input);
  if (process.platform !== 'win32') throw new Error('O encerramento pela lista de portas está disponível no Windows.');
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = ''; let done = false;
    const finish = (error?: Error) => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(); };
    const timer = setTimeout(() => { child.kill(); finish(new Error('A operação excedeu o tempo limite. Atualize a lista antes de tentar novamente.')); }, 20000);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', text => { output += text; if (output.length > 16384) { child.kill(); finish(new Error('Resposta inesperada do Windows. Atualize a lista.')); } });
    child.stderr.resume(); child.stdin.on('error', () => {}); child.stdin.end(JSON.stringify(target));
    child.once('error', () => finish(new Error('Não foi possível iniciar o controle de processos do Windows.')));
    child.once('close', code => {
      try { const result = JSON.parse(output.replace(/^\uFEFF/, '')); finish(code === 0 && result.ok === true ? undefined : new Error(`Não foi possível encerrar: ${String(result.erro || 'operação recusada pelo Windows').slice(0, 500)}`)); }
      catch { finish(new Error('O Windows não confirmou a operação. Atualize a lista e verifique as permissões da sua conta.')); }
    });
  });
}
