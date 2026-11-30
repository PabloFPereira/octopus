// Shared by inventory and termination so protected rows cannot become actionable
// through a renderer request. No command lines or environment variables are read.
export const windowsProcessInventory = `
$processes=@{}
Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,WorkingSetSize,CreationDate | ForEach-Object { $processes[[int]$_.ProcessId]=$_ }
$serviceIds=@{}
Get-CimInstance Win32_Service -Property ProcessId | ForEach-Object { if($_.ProcessId -gt 0){$serviceIds[[int]$_.ProcessId]=$true} }
$octopusId=${process.pid}
$ancestors=@{}; $ancestor=$octopusId
for($i=0;$i -lt 64 -and $ancestor -gt 0 -and !$ancestors.ContainsKey($ancestor);$i++) { $ancestors[$ancestor]=$true; $ancestor=[int]$processes[$ancestor].ParentProcessId }
function Get-BlockReason([int]$owner) {
 if($owner -le 4){return 'Processo protegido do Windows.'}
 $proc=$processes[$owner]
 if(!$proc -or !$proc.CreationDate){return 'Não foi possível verificar a identidade do processo.'}
 if($serviceIds.ContainsKey($owner) -or $proc.Name -match '^(System|Registry|Memory Compression|smss|csrss|wininit|winlogon|services|lsass|svchost|dwm|explorer|fontdrvhost|sihost|taskhostw|spoolsv|audiodg|MsMpEng|SecurityHealthService)(\\.exe)?$'){return 'Serviço ou processo protegido do Windows.'}
 if($ancestors.ContainsKey($owner)){return 'Processo do Octopus ou do terminal que o iniciou.'}
 $cursor=$proc; $seen=@{}
 for($i=0;$i -lt 64 -and $null -ne $cursor;$i++) {
  $next=[int]$cursor.ParentProcessId
  if($next -eq $octopusId){return 'Processo iniciado pelo Octopus. Use o controle da sessão ou do servidor.'}
  if($next -le 0 -or $seen.ContainsKey($next)){break}; $seen[$next]=$true; $cursor=$processes[$next]
 }
 return $null
}
`;
