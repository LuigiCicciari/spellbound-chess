# Spellbound Chess: complete, restorable backup of the Supabase database to this computer (Windows).
# Read-only on the database. Needs the PostgreSQL 17 command-line tools (see README, "Backup and restore").
#
# Run:  powershell -ExecutionPolicy Bypass -File backup.ps1
# It asks for the Session pooler connection string (Supabase -> Connect) and the database password (typed, hidden).
# It writes a folder spellbound-backup-<date> next to this script containing:
#   schema.sql            the public schema: tables, views, functions, triggers, RLS policies, grants, default privileges
#   data-public.sql       every row in public
#   data-auth.sql         sign-in accounts: auth.users and auth.identities (sessions are not kept; people sign in again)
#   acl.sql               every grant exactly as it is now (a new project adds its own defaults; this undoes them)
#   fingerprint-source.txt  row counts and hashes of every table, function, policy and grant, to check a restore
$ErrorActionPreference = 'Stop'
$env:PGCLIENTENCODING = 'UTF8'                     # function bodies contain non-ASCII characters; never convert them
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$bin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
       Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1
if (-not $bin) { throw 'pg_dump was not found. Install the PostgreSQL 17 command-line tools first (README, "Backup and restore").' }
$pgDump = $bin.FullName; $psql = Join-Path $bin.DirectoryName 'psql.exe'
$major = [int]((& $pgDump --version) -replace '^\D*(\d+).*$', '$1')
if ($major -lt 17) { throw "pg_dump $major is too old for the Supabase database (Postgres 17). Install version 17 or newer." }

$conn = (Read-Host 'Paste the Session pooler connection string (Supabase -> Connect)').Trim()
$conn = $conn -replace ':\[YOUR-PASSWORD\]@', '@'
if ($conn -match '^(postgres(ql)?://[^:/@]+):[^@]+@') {     # a real password pasted in: never pass it on the command line
  $conn = $conn -replace '^(postgres(ql)?://[^:/@]+):[^@]+@', '$1@'
  Write-Host 'The password was removed from the connection string; type it at the next prompt instead.'
}
if ($conn -notmatch '^postgres(ql)?://') { throw 'That does not look like a connection string (it should start with postgresql://).' }
if ($conn -notmatch 'sslmode=') { $conn += $(if ($conn.Contains('?')) { '&' } else { '?' }) + 'sslmode=require' }
$secure = Read-Host 'Database password (hidden)' -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))

$out = Join-Path $here ('spellbound-backup-' + (Get-Date -Format 'yyyy-MM-dd-HHmm'))
New-Item -ItemType Directory -Path $out | Out-Null
function Step($name, [scriptblock]$cmd) {
  Write-Host "  $name..." -NoNewline
  & $cmd
  if ($LASTEXITCODE -ne 0) { throw "$name failed (exit $LASTEXITCODE). Nothing was changed in the database." }
  Write-Host ' done'
}
try {
  Write-Host "Backing up to $out"
  Step 'schema'      { & $pgDump $conn --encoding=UTF8 --schema-only --schema=public --file "$out\schema.sql" }
  Step 'data'        { & $pgDump $conn --encoding=UTF8 --data-only --schema=public --file "$out\data-public.sql" }
  Step 'sign-ins'    { & $pgDump $conn --encoding=UTF8 --data-only --table=auth.users --table=auth.identities --file "$out\data-auth.sql" }
  Step 'grants'      { & $psql $conn -X -q -v ON_ERROR_STOP=1 -f "$here\acl-export.sql" -o "$out\acl.sql" }
  Step 'fingerprint' { & $psql $conn -X -q -v ON_ERROR_STOP=1 -f "$here\fingerprint.sql" -o "$out\fingerprint-source.txt" }
} finally {
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
}

# sanity checks: every file there, and the core tables in it
$checks = @(
  @("$out\schema.sql", 'CREATE TABLE public.players'),
  @("$out\data-public.sql", 'COPY public.players'),
  @("$out\data-auth.sql", 'PostgreSQL database dump'),
  @("$out\acl.sql", 'REVOKE ALL ON TABLE public.players'),
  @("$out\fingerprint-source.txt", 'table public.players rows=')
)
foreach ($c in $checks) {
  if (-not (Select-String -Path $c[0] -SimpleMatch $c[1] -Quiet)) { throw "Check failed: $($c[0]) does not contain '$($c[1])'." }
}
Write-Host ''
Write-Host 'Backup complete. Rows per table:'
Get-Content "$out\fingerprint-source.txt" | Where-Object { $_ -like 'table *' } | ForEach-Object { '  ' + ($_ -replace ' hash=.*$', '') }
Write-Host ''
Write-Host "Keep this folder somewhere safe (for example, also copy it to a USB drive or cloud storage): $out"
