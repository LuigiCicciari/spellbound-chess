# Spellbound Chess: restore a backup made by backup.ps1 into a NEW, empty Supabase project (Windows).
# Supabase documents restoring into a new project; this never restores over the live one.
#
# Run:  powershell -ExecutionPolicy Bypass -File restore.ps1 -Backup <path to the spellbound-backup-... folder>
# Before: create the new project. After: the manual steps in README, "Backup and restore" (Auth settings, SMTP,
# Edge Functions and their secrets, config.js), because those are not in a database backup.
param([Parameter(Mandatory = $true)][string]$Backup)
$ErrorActionPreference = 'Stop'
$env:PGCLIENTENCODING = 'UTF8'                     # function bodies contain non-ASCII characters; never convert them
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
foreach ($f in 'schema.sql', 'data-public.sql', 'data-auth.sql', 'acl.sql', 'fingerprint-source.txt') {
  if (-not (Test-Path (Join-Path $Backup $f))) { throw "$f is missing from $Backup." }
}
$bin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
       Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1
if (-not $bin) { throw 'psql was not found. Install the PostgreSQL 17 command-line tools first.' }
$psql = $bin.FullName

$conn = (Read-Host 'Paste the NEW project''s Session pooler connection string').Trim()
$conn = $conn -replace ':\[YOUR-PASSWORD\]@', '@'
if ($conn -match '^(postgres(ql)?://[^:/@]+):[^@]+@') {     # a real password pasted in: never pass it on the command line
  $conn = $conn -replace '^(postgres(ql)?://[^:/@]+):[^@]+@', '$1@'
  Write-Host 'The password was removed from the connection string; type it at the next prompt instead.'
}
if ($conn -notmatch 'sslmode=') { $conn += $(if ($conn.Contains('?')) { '&' } else { '?' }) + 'sslmode=require' }
$secure = Read-Host 'The NEW project''s database password (hidden)' -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
try {
  # refuse anything but an empty project, so this can never overwrite the live game
  $tables = & $psql $conn -X -At -c "select count(*) from pg_tables where schemaname = 'public'"
  if ($LASTEXITCODE -ne 0) { throw 'Could not connect to the new project.' }
  if ([int]$tables -ne 0) { throw "The target project already has $tables tables in public. Restore only into a new, empty project." }

  # skipped: the statements that create and describe the public schema (every project already has it), and default
  # privileges of Supabase's own roles (every project already has them, and postgres may not change them)
  $schema = Join-Path $Backup 'schema-restore.sql'
  # The file is filtered as one text, so every other byte stays exactly as dumped (function bodies may contain
  # Windows line endings; rewriting lines would change them). UTF-8 without a byte-order mark, both ways.
  $utf8 = [Text.UTF8Encoding]::new($false)
  $text = [IO.File]::ReadAllText((Join-Path $Backup 'schema.sql'), $utf8)
  $skip = '(?m)^(?:CREATE SCHEMA public;|ALTER SCHEMA public OWNER TO [^\r\n]*;|COMMENT ON SCHEMA public IS [^\r\n]*;|ALTER DEFAULT PRIVILEGES FOR ROLE (?!postgres )[^\r\n]*)\r?\n'
  [IO.File]::WriteAllText($schema, [regex]::Replace($text, $skip, ''), $utf8)

  $usesCron = Select-String -Path (Join-Path $Backup 'schema.sql') -SimpleMatch 'account_maintenance' -Quiet
  if ($usesCron) {
    Write-Host 'Turning on pg_cron (needed by the v1.5.0 maintenance)...'
    & $psql $conn -X -q -v ON_ERROR_STOP=1 -c 'create extension if not exists pg_cron with schema pg_catalog'
    if ($LASTEXITCODE -ne 0) { throw 'Could not turn on pg_cron. Turn it on in Integrations -> Cron, then run this again.' }
  }

  Write-Host 'Restoring (one transaction: all or nothing)...'
  & $psql $conn -X --single-transaction -v ON_ERROR_STOP=1 -f $schema `
      -c 'SET session_replication_role = replica' -f (Join-Path $Backup 'data-public.sql') -f (Join-Path $Backup 'data-auth.sql') `
      -c 'SET session_replication_role = origin' -f (Join-Path $Backup 'acl.sql')
  if ($LASTEXITCODE -ne 0) { throw 'The restore failed and was rolled back; the new project is still empty. Send the error to support.' }

  if ($usesCron) {
    & $psql $conn -X -q -v ON_ERROR_STOP=1 -c "select cron.schedule('spellbound-account-maintenance', '17 * * * *', 'select public.account_maintenance()')"
    if ($LASTEXITCODE -ne 0) { throw 'Restored, but the maintenance schedule could not be created. Run that line from supabase-update-v1.5.0.sql.' }
  }

  $check = Join-Path $Backup 'fingerprint-restored.txt'
  & $psql $conn -X -q -v ON_ERROR_STOP=1 -f "$here\fingerprint.sql" -o $check
  $diff = Compare-Object (Get-Content -Encoding UTF8 (Join-Path $Backup 'fingerprint-source.txt')) (Get-Content -Encoding UTF8 $check)
  if ($diff) { $diff | Format-Table -AutoSize | Out-String | Write-Host; throw 'The restored copy differs from the backup (shown above).' }
  Write-Host 'Restored. Every table, row, function, policy and grant matches the backup.'
  Write-Host 'Next: the manual steps in README, "Backup and restore".'
} finally {
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
}
