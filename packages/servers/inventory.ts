import { spawn } from 'node:child_process';
import path from 'node:path';
import type { LocalListener } from '../contracts';
import { windowsProcessInventory } from './windows-processes';

export interface RawListener extends LocalListener { ancestrais: number[] }
export interface ListenerInventory { portas: RawListener[]; aviso: string | null }
// No command lines, environment variables, or executable arguments are queried.
const windowsInventoryScript = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
${windowsProcessInventory}
$connections=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Sort-Object LocalPort,OwningProcess | Group-Object LocalPort,OwningProcess)
$rows=@($connections | Select-Object -First 1000 | ForEach-Object {
 $entry=$_.Group[0]; $owner=[int]$entry.OwningProcess; $proc=$processes[$owner]; $parents=@(); $parent=$proc; $seen=@{}
 for($i=0;$i -lt 16 -and $null -ne $parent;$i++) { $next=[int]$parent.ParentProcessId; if($next -le 0 -or $seen.ContainsKey($next)){break};$parents+=$next;$seen[$next]=$true;$parent=$processes[$next] }
 $started=$null; if($proc -and $proc.CreationDate){$started=$proc.CreationDate.ToUniversalTime().ToString('o')}
 [ordered]@{porta=[int]$entry.LocalPort;pid=$owner;processo=if($proc){[string]$proc.Name}else{'Processo indisponível'};enderecos=@($_.Group.LocalAddress | Sort-Object -Unique);memoria_bytes=if($proc -and $proc.WorkingSetSize){[long]$proc.WorkingSetSize}else{$null};inicio_timestamp=$started;ancestrais=@($parents);bloqueio_encerramento=(Get-BlockReason $owner)}
})
ConvertTo-Json -InputObject @{portas=$rows;aviso=if($connections.Count -gt 1000){'Exibindo as primeiras 1.000 portas em escuta.'}else{$null}} -Depth 5 -Compress
`;

export async function discoverLocalListeners(): Promise<ListenerInventory> {
  if (process.platform !== 'win32') return { portas: [], aviso: 'A descoberta automática de portas está disponível no Windows. O cadastro de servidores continua disponível.' };
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise(resolve => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', windowsInventoryScript], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    let text = ''; let diagnostics = ''; let settled = false;
    const finish = (value: ListenerInventory) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { child.kill(); finish({ portas: [], aviso: 'A consulta de portas excedeu o tempo limite. Tente atualizar novamente.' }); }, 12000);
    child.stdout.on('data', data => { text += data.toString('utf8'); if (text.length > 2 * 1024 * 1024) { child.kill(); finish({ portas: [], aviso: 'A consulta de portas excedeu o limite de dados.' }); } });
    child.stderr.on('data', data => { diagnostics = (diagnostics + data.toString('utf8')).slice(-2048); });
    child.once('error', () => finish({ portas: [], aviso: 'Não foi possível consultar as portas do Windows.' }));
    child.once('close', code => {
      if (code !== 0) { finish({ portas: [], aviso: 'O Windows não disponibilizou o inventário de portas. Confira as permissões da sua conta e tente novamente.' }); return; }
      try {
        const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
        const rows: RawListener[] = (Array.isArray(parsed.portas) ? parsed.portas : []).filter((row: any) => Number.isInteger(row.porta) && row.porta > 0 && row.porta <= 65535 && Number.isInteger(row.pid) && row.pid >= 0).map((row: any) => {
          const addresses = (Array.isArray(row.enderecos) ? row.enderecos : []).map(String);
          const loopback = addresses.some((host: string) => host === '0.0.0.0' || host === '::' || host.startsWith('127.') || host === '::1');
          const ipv6 = !addresses.some((host: string) => host === '0.0.0.0' || host.startsWith('127.'));
          return { ...row, processo: String(row.processo ?? 'Processo indisponível').slice(0, 200), enderecos: addresses,
            servidor_id: null, url: loopback ? `${[443,8443].includes(row.porta) ? 'https' : 'http'}://${ipv6 ? '[::1]' : '127.0.0.1'}:${row.porta}` : null,
            memoria_bytes: typeof row.memoria_bytes === 'number' ? row.memoria_bytes : null, inicio_timestamp: typeof row.inicio_timestamp === 'string' ? row.inicio_timestamp : null,
            ancestrais: (Array.isArray(row.ancestrais) ? row.ancestrais : []).filter(Number.isInteger) };
        });
        finish({ portas: rows, aviso: typeof parsed.aviso === 'string' ? parsed.aviso : null });
      } catch { finish({ portas: [], aviso: 'A resposta do inventário de portas não pôde ser lida.' }); }
    });
  });
}
