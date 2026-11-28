function Assert-AcceptanceWorktree {
  param([hashtable]$ReviewedCheckpointHashes)

  $baselineRef = 'refs/remotes/origin/backup/20261115-114533-candidate-04k4'
  $head = git rev-parse --verify 'HEAD^{commit}'
  if ($LASTEXITCODE -ne 0 -or $head -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid Git HEAD.' }
  $baseline = git rev-parse --verify "${baselineRef}^{commit}"
  if ($LASTEXITCODE -ne 0 -or $head -cne $baseline) { throw 'HEAD does not match the local backup baseline.' }
  $branch = git branch --show-current
  if ($LASTEXITCODE -ne 0 -or $branch -cne 'codex/continue-04l-from-backup') { throw 'Unexpected acceptance branch.' }

  $expected = @{
    'apps/api/src/app.ts' = '28F0895489166E9D41C380286121B80540907060165E5E92A5B6B6FC9EB09047'
    'apps/api/src/security.integration.test.ts' = 'B532FEEFF34A199E2C12C41136339F73B060D433D7A7F365FA1873D165AB18A4'
  }
  $checkpointPaths = @(
    'scripts/acceptance-preflight.ps1',
    'scripts/test-shuttle-e2e.ps1',
    'scripts/test-f4-real-e2e.ps1',
    'apps/api/src/server.ts',
    'services/ml/app/activity_training.py',
    'services/ml/tests/test_activity_training.py',
    'apps/api/src/e2e-fixture.ts',
    'apps/api/src/e2e-fixture.test.ts',
    'e2e/shuttle-finance-journey.spec.ts',
    'scripts/test-acceptance-failure.ps1'
  )
  if ($ReviewedCheckpointHashes.Count -ne $checkpointPaths.Count) { throw 'Supply the reviewed hashes for all acceptance checkpoint paths.' }
  foreach ($path in $checkpointPaths) {
    $hash = $ReviewedCheckpointHashes[$path]
    if ($hash -isnot [string] -or $hash -notmatch '^[0-9a-f]{64}$') { throw "Missing or invalid reviewed hash for $path." }
    $expected[$path] = $hash
  }

  $status = @(git --no-optional-locks status --porcelain=v1 --untracked-files=all --ignore-submodules=none)
  if ($LASTEXITCODE -ne 0 -or $status.Count -ne $expected.Count) { throw 'Unexpected Git worktree status.' }
  foreach ($entry in $status) {
    if ($entry -cnotmatch '^(?<state> M|\?\?) (?<path>[a-zA-Z0-9_./-]+)$') { throw 'Expected only reviewed unstaged edits and the new preflight helper.' }
    $path = $Matches.path
    $expectedState = if ($path -cin @('scripts/acceptance-preflight.ps1', 'apps/api/src/e2e-fixture.test.ts', 'scripts/test-acceptance-failure.ps1')) { '??' } else { ' M' }
    if ($Matches.state -cne $expectedState -or -not $expected.ContainsKey($path)) { throw "Unexpected Git status for $path." }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected[$path]) { throw "Reviewed worktree hash mismatch for $path." }
  }
  Write-Host "Verified acceptance baseline $head and $($expected.Count) worktree fingerprints."
}

function Initialize-AcceptanceJobType {
  if (-not ('NovoAcceptanceNativeJob' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class NovoAcceptanceNativeJob {
    static readonly ConditionalWeakTable<SafeFileHandle, List<Process>> Children =
        new ConditionalWeakTable<SafeFileHandle, List<Process>>();
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits {
        public long PerProcessTime, PerJobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits {
        public BasicLimits Basic;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
        public uint PageFaultCount, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes {
        public int Length;
        public IntPtr Descriptor;
        public int Inherit;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfo {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XCount, YCount, Fill, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfoEx {
        public StartupInfo Startup;
        public IntPtr Attributes;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", EntryPoint = "CreateJobObjectW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", EntryPoint = "OpenJobObjectW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(SafeFileHandle job, int informationClass, ref ExtendedLimits limits, int length);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool IsProcessInJob(IntPtr process, SafeFileHandle job, out bool belongsToJob);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateJobObject(SafeFileHandle job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool QueryInformationJobObject(SafeFileHandle job, int informationClass, out Accounting info, int length, IntPtr returnedLength);
    [DllImport("kernel32.dll", EntryPoint = "CreateFileW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, ref SecurityAttributes attributes, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr oldValue, IntPtr returnSize);
    [DllImport("kernel32.dll")]
    static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", EntryPoint = "CreateProcessW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string file, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
        bool inheritHandles, uint flags, IntPtr environment, string directory, ref StartupInfoEx startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(SafeFileHandle thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(SafeFileHandle process, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(SafeFileHandle handle, uint milliseconds);

    public static void Close(SafeFileHandle job) {
        try {
            List<Process> children;
            if (Children.TryGetValue(job, out children)) {
                foreach (var child in children) child.Dispose();
                Children.Remove(job);
            }
        } finally {
            job.Dispose();
        }
    }

    public static SafeFileHandle Create(string name) {
        var job = CreateJobObject(IntPtr.Zero, name);
        int createdError = Marshal.GetLastWin32Error();
        if (job.IsInvalid) throw new Win32Exception(createdError);
        if (createdError == 183) {
            job.Dispose();
            throw new InvalidOperationException("An acceptance job already exists for this run.");
        }
        var limits = new ExtendedLimits();
        limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf<ExtendedLimits>())) return job;
        int error = Marshal.GetLastWin32Error();
        job.Dispose();
        throw new Win32Exception(error);
    }

    public static bool RunJobAbsent(string name) {
        using (var job = OpenJobObject(4, false, name)) {
            int error = Marshal.GetLastWin32Error();
            if (!job.IsInvalid) return false;
            if (error == 2) return true;
            throw new Win32Exception(error);
        }
    }

    static SafeFileHandle ChildFile(string path, uint access, uint creation) {
        var security = new SecurityAttributes { Length = Marshal.SizeOf<SecurityAttributes>(), Inherit = 1 };
        var file = CreateFile(path, access, 3, ref security, creation, 0x80, IntPtr.Zero);
        if (file.IsInvalid) {
            int error = Marshal.GetLastWin32Error();
            file.Dispose();
            throw new Win32Exception(error);
        }
        return file;
    }

    static string Quote(string value) {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
            result.Append(c);
            slashes = 0;
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    public sealed class SuspendedChild : IDisposable {
        readonly SafeFileHandle nativeProcess, thread;
        readonly int id;
        bool resumed;
        public int Id { get { return id; } }

        internal SuspendedChild(IntPtr process, IntPtr primaryThread, int id) {
            nativeProcess = new SafeFileHandle(process, true);
            thread = new SafeFileHandle(primaryThread, true);
            this.id = id;
        }

        public Process Resume(SafeFileHandle job) {
            if (!Contains(job, nativeProcess.DangerousGetHandle()))
                throw new InvalidOperationException("Suspended process is not in the acceptance job.");
            var process = Process.GetProcessById(id);
            try {
                // Hold the handle before resume so fast exits retain a queryable exit code.
                GC.KeepAlive(process.Handle);
                GC.KeepAlive(process.StartTime);
                uint suspensionCount = ResumeThread(thread);
                if (suspensionCount == uint.MaxValue) throw new Win32Exception(Marshal.GetLastWin32Error());
                if (suspensionCount != 1) throw new InvalidOperationException("Unexpected suspended-thread count.");
                resumed = true;
                Children.GetOrCreateValue(job).Add(process);
                return process;
            } catch {
                process.Dispose();
                throw;
            }
        }

        public void Dispose() {
            try {
                if (!resumed && !TerminateProcess(nativeProcess, 1)) {
                    int error = Marshal.GetLastWin32Error();
                    if (WaitForSingleObject(nativeProcess, 0) != 0) throw new Win32Exception(error);
                }
            } finally {
                thread.Dispose();
                nativeProcess.Dispose();
            }
        }
    }

    public static SuspendedChild StartSuspended(SafeFileHandle job, string executable, string[] arguments, string directory, string log, string errorLog) {
        using (var input = ChildFile("NUL", 0x80000000, 3))
        using (var output = ChildFile(log, 0x40000000, 2))
        using (var error = ChildFile(errorLog, 0x40000000, 2)) {
            bool jobRef = false, initialized = false;
            IntPtr list = IntPtr.Zero, handles = IntPtr.Zero, jobs = IntPtr.Zero, size = IntPtr.Zero;
            try {
                job.DangerousAddRef(ref jobRef);
                InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
                if (size == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
                list = Marshal.AllocHGlobal(size);
                if (!InitializeProcThreadAttributeList(list, 2, 0, ref size))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                initialized = true;
                handles = Marshal.AllocHGlobal(3 * IntPtr.Size);
                Marshal.WriteIntPtr(handles, 0, input.DangerousGetHandle());
                Marshal.WriteIntPtr(handles, IntPtr.Size, output.DangerousGetHandle());
                Marshal.WriteIntPtr(handles, 2 * IntPtr.Size, error.DangerousGetHandle());
                jobs = Marshal.AllocHGlobal(IntPtr.Size);
                Marshal.WriteIntPtr(jobs, job.DangerousGetHandle());
                // Inherit only the redirected handles, never the job handle itself.
                if (!UpdateProcThreadAttribute(list, 0, new IntPtr(0x20002), handles, new IntPtr(3 * IntPtr.Size), IntPtr.Zero, IntPtr.Zero)
                    || !UpdateProcThreadAttribute(list, 0, new IntPtr(0x2000D), jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                var startup = new StartupInfoEx {
                    Attributes = list,
                    Startup = new StartupInfo {
                        Size = Marshal.SizeOf<StartupInfoEx>(), Flags = 0x100,
                        Input = input.DangerousGetHandle(), Output = output.DangerousGetHandle(), Error = error.DangerousGetHandle()
                    }
                };
                var command = new StringBuilder(Quote(executable));
                foreach (string argument in arguments) command.Append(' ').Append(Quote(argument));
                ProcessInfo info;
                // EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW.
                if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080004, IntPtr.Zero, directory, ref startup, out info))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                return new SuspendedChild(info.Process, info.Thread, info.ProcessId);
            } finally {
                if (initialized) DeleteProcThreadAttributeList(list);
                Marshal.FreeHGlobal(jobs);
                Marshal.FreeHGlobal(handles);
                Marshal.FreeHGlobal(list);
                if (jobRef) job.DangerousRelease();
            }
        }
    }

    public static bool Contains(SafeFileHandle job, IntPtr process) {
        bool belongsToJob;
        if (!IsProcessInJob(process, job, out belongsToJob)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return belongsToJob;
    }

    public static void Stop(SafeFileHandle job) {
        if (!TerminateJobObject(job, 1)) throw new Win32Exception(Marshal.GetLastWin32Error());
        WaitEmpty(job);
    }

    public static void WaitEmpty(SafeFileHandle job) {
        var timer = System.Diagnostics.Stopwatch.StartNew();
        do {
            Accounting info;
            if (!QueryInformationJobObject(job, 1, out info, Marshal.SizeOf<Accounting>(), IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            if (info.ActiveProcesses == 0) return;
            System.Threading.Thread.Sleep(50);
        } while (timer.ElapsedMilliseconds < 5000);
        throw new TimeoutException("Acceptance processes did not exit within five seconds.");
    }
}
'@
  }
}

function Get-AcceptanceSessionId {
  $process = [Diagnostics.Process]::GetCurrentProcess()
  try { return $process.SessionId } finally { $process.Dispose() }
}

function New-AcceptanceJob {
  Initialize-AcceptanceJobType
  # Launchers define runId before opening the job, including F4 before exporting its environment.
  $callingRun = Get-Variable -Name runId -Scope 1 -ValueOnly -ErrorAction SilentlyContinue
  $recordRun = [bool]$callingRun
  if (-not $recordRun) { $callingRun = [guid]::NewGuid().ToString('N') }
  if ($callingRun -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid acceptance job run ID.' }
  $job = [NovoAcceptanceNativeJob]::Create("Local\NovoAcceptance-$callingRun")
  try {
    if ($recordRun) {
      $record = Join-Path $PSScriptRoot "../work/e2e-job-$callingRun.log"
      # This record is written before any service or fixture writer can start.
      Set-Content -LiteralPath $record -Value "$callingRun|$(Get-AcceptanceSessionId)" -ErrorAction Stop
    }
    return $job
  } catch {
    $job.Dispose()
    throw
  }
}

function Resume-AcceptanceChild { param($Child, $Job) $Child.Resume($Job) }

function Start-AcceptanceProcess {
  param($Job, [string]$Executable, [string[]]$Arguments, [string]$Directory, [string]$Log, [string]$ErrorLog)

  $resolved = (Get-Command -Name $Executable -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $child = [NovoAcceptanceNativeJob]::StartSuspended($Job, $resolved, $Arguments, $Directory, $Log, $ErrorLog)
  try {
    $process = Resume-AcceptanceChild $child $Job
    Write-Host "Acceptance run $env:NOVO_E2E_RUN_ID PID $($process.Id) executable $resolved started $($process.StartTime.ToUniversalTime().ToString('o'))."
    return $process
  } finally {
    $child.Dispose()
  }
}

function Get-AcceptanceListeners {
  param([int[]]$Ports)
  Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -In $Ports
}

function Test-AcceptanceListenerOwner {
  param($Job, [int]$ProcessId)
  $process = Get-Process -Id $ProcessId -ErrorAction Stop
  try {
    return [NovoAcceptanceNativeJob]::Contains($Job, $process.Handle)
  } finally {
    $process.Dispose()
  }
}

function Assert-AcceptanceListenersOwned {
  param($Job, [int[]]$Ports)
  $listeners = @(Get-AcceptanceListeners $Ports)
  foreach ($port in $Ports) {
    $matchesForPort = @($listeners | Where-Object LocalPort -EQ $port)
    if ($matchesForPort.Count -ne 1 -or $matchesForPort[0].LocalAddress -cne '127.0.0.1') {
      throw "Expected a single IPv4 loopback listener for acceptance port $port."
    }
    $owner = $matchesForPort[0].OwningProcess
    if (-not (Test-AcceptanceListenerOwner $Job $owner)) {
      throw "Listener on port $port (PID $owner) is outside this acceptance job. Acceptance stopped."
    }
    Write-Host "Acceptance job owns listener 127.0.0.1:${port} (PID $owner)."
  }
}

function Wait-AcceptancePortsReleased {
  param([int[]]$Ports, [string]$RunId, [int]$TimeoutMs = 5000)
  $timer = [Diagnostics.Stopwatch]::StartNew()
  do {
    $listeners = @(Get-AcceptanceListeners $Ports)
    if (-not $listeners.Count) { return }
    if ($timer.ElapsedMilliseconds -ge $TimeoutMs) { break }
    Start-Sleep -Milliseconds 100
  } while ($true)
  $owners = ($listeners | ForEach-Object { "port $($_.LocalPort) PID $($_.OwningProcess)" }) -join ', '
  throw "Acceptance failed for run $RunId. Listeners remained after job cleanup: $owners."
}

function Stop-AcceptanceJob { param($Job) [NovoAcceptanceNativeJob]::Stop($Job) }
function Confirm-AcceptanceJobEmpty { param($Job) [NovoAcceptanceNativeJob]::WaitEmpty($Job) }
function Close-AcceptanceJob { param($Job) [NovoAcceptanceNativeJob]::Close($Job) }

function Assert-RecoveryJobClosed {
  param([string]$RunId)
  if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid recovery run ID.' }
  Initialize-AcceptanceJobType
  $record = Join-Path $PSScriptRoot "../work/e2e-job-$RunId.log"
  $runSession = "$RunId|$(Get-AcceptanceSessionId)"
  if (-not (Test-Path -LiteralPath $record -PathType Leaf) -or
      (Get-Content -LiteralPath $record -Raw).Trim() -cne $runSession) {
    throw 'No native job record for this run in the current Windows session. Automatic recovery cannot prove writers stopped.'
  }
  # A live launcher or a draining job cannot be treated as quiescent.
  if (-not [NovoAcceptanceNativeJob]::RunJobAbsent("Local\NovoAcceptance-$RunId")) {
    throw 'The acceptance job still exists. Recovery cannot prove writers stopped.'
  }
}

function Invoke-AcceptanceFixtureRecovery {
  param([string]$RunId)
  if ($env:NOVO_E2E_RUN_ID -cne $RunId) { throw 'Recovery does not match the active fixture run ID.' }
  Push-Location (Join-Path $PSScriptRoot '../apps/api')
  try {
    # The CLI rechecks container, volume and database identity on its Prisma transaction.
    & node --import tsx src/e2e-fixture.ts recover
    if ($LASTEXITCODE -ne 0) { throw 'Fixture recovery returned a nonzero exit code.' }
    Write-Host "Fixture recovery completed for run $RunId."
  } finally {
    Pop-Location
  }
}

function Stop-AcceptanceRun {
  param($Job, [string]$RunId, [int[]]$Ports, [switch]$RecoverFixtures)

  $failures = [Collections.Generic.List[string]]::new()
  $writersStopped = $false
  if ($Job) {
    try {
      Stop-AcceptanceJob $Job
      $writersStopped = $true
    } catch {
      $failures.Add("Process teardown failed: $($_.Exception.Message)")
      try {
        Confirm-AcceptanceJobEmpty $Job
        $writersStopped = $true
      } catch {
        $failures.Add("Fixture writer shutdown could not be proved: $($_.Exception.Message)")
      }
    } finally {
      try { Close-AcceptanceJob $Job } catch { $failures.Add("Job handle teardown failed: $($_.Exception.Message)") }
    }
  } elseif ($RecoverFixtures) {
    try {
      Assert-RecoveryJobClosed $RunId
      $writersStopped = $true
    } catch {
      $failures.Add("Fixture writer shutdown could not be proved: $($_.Exception.Message)")
    }
  }
  if ($RecoverFixtures) {
    if ($writersStopped) {
      try { Invoke-AcceptanceFixtureRecovery $RunId } catch {
        $failures.Add("Fixture recovery failed: $($_.Exception.Message)")
      }
    } else {
      $failures.Add("Fixture recovery deferred for run $RunId. Verify writer shutdown before recovery-only.")
    }
  }
  if ($Job) {
    try { Wait-AcceptancePortsReleased $Ports $RunId } catch { $failures.Add($_.Exception.Message) }
  }
  if ($failures.Count) { throw "Acceptance cleanup failed for run ${RunId}:`n$($failures -join "`n")" }
}

function Complete-AcceptanceRun {
  param($Job, [string]$RunId, [int[]]$Ports, [switch]$RecoverFixtures, [System.Management.Automation.ErrorRecord]$InitialError)

  try {
    Stop-AcceptanceRun $Job $RunId $Ports -RecoverFixtures:$RecoverFixtures
  } catch {
    if ($InitialError) {
      throw "Acceptance failed for run ${RunId}: $($InitialError.Exception.Message)`nCleanup also failed: $($_.Exception.Message)"
    }
    throw
  }
  if ($InitialError) { throw $InitialError }
}

function Assert-DisposableContainer {
  param([string]$DatabaseUrl, [string]$Container, [string]$ExpectedVolume, [switch]$ConfirmDisposableQa)

  if (-not $ConfirmDisposableQa) { throw 'The disposable target requires explicit approval before this launcher can run.' }
  if ($Container -cne 'novo-cp6-qa-pg17' -or
      $ExpectedVolume -cne '801f24826579d9cf556b9bde445b03447e2511b0d4fb7b8ca3688aabb67a3905') {
    throw 'Unexpected disposable QA container or volume.'
  }
  $databaseUri = $null
  if (-not [Uri]::TryCreate($DatabaseUrl, [UriKind]::Absolute, [ref]$databaseUri) -or $DatabaseUri.Scheme -cne 'postgresql' -or
      $DatabaseUri.Host -cne '127.0.0.1' -or $DatabaseUri.Port -ne 15436 -or
      $DatabaseUri.AbsolutePath -cne '/novo_test' -or $DatabaseUri.Fragment -or
      $DatabaseUri.Query -cne '?schema=public' -or $DatabaseUri.UserInfo -cnotmatch '^novo_qa:[A-F0-9]{64}$' -or
      $env:SHADOW_DATABASE_URL -or ($env:DIRECT_URL -and $env:DIRECT_URL -cne $DatabaseUri.OriginalString)) {
    throw 'Database URL must match the disposable CP6 QA fixture contract.'
  }
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI is unavailable.' }
  $endpoint = docker context inspect --format '{{.Endpoints.docker.Host}}' desktop-linux 2>$null
  if ($LASTEXITCODE -ne 0 -or $endpoint -cne 'npipe:////./pipe/dockerDesktopLinuxEngine') {
    throw 'Expected the local Docker Desktop Linux endpoint.'
  }
  # Select metadata only. Full Docker inspect includes the container environment.
  $format = '{"running":{{json .State.Running}},"image":{{json .Config.Image}},"ports":{{json .NetworkSettings.Ports}},"mounts":{{json .Mounts}}}'
  $metadata = docker --context desktop-linux container inspect --format $format $Container 2>$null
  if ($LASTEXITCODE -ne 0 -or -not $metadata) { throw 'Unable to inspect approved disposable container.' }
  $details = $metadata | ConvertFrom-Json -AsHashtable
  if ($details.running -ne $true -or $details.image -cne 'postgres:17-alpine') { throw 'Unexpected disposable PostgreSQL state or image.' }
  $bindings = @($details.ports['5432/tcp'])
  if ($bindings.Count -ne 1 -or $bindings[0].HostIp -cne '127.0.0.1' -or $bindings[0].HostPort -cne '15436') {
    throw 'Unexpected disposable PostgreSQL port binding.'
  }
  $mounts = @($details.mounts | Where-Object { $_.Destination -ceq '/var/lib/postgresql/data' })
  if ($mounts.Count -ne 1 -or $mounts[0].Type -cne 'volume' -or $mounts[0].Name -cne $ExpectedVolume) {
    throw 'Unexpected disposable PostgreSQL data mount.'
  }
}

function Invoke-DisposablePsql {
  param([string]$Container, [string]$Description, [string]$Query)

  # Use the initialized container password internally. Only intended metadata is returned.
  $command = 'PGPASSWORD="$POSTGRES_PASSWORD" PGOPTIONS="-c default_transaction_read_only=on" exec psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5432 -U novo_qa -d novo_test -Atq -c "$1"'
  $result = docker --context desktop-linux exec $Container sh -c $command 'novo-e2e-read-only' $Query 2>$null
  if ($LASTEXITCODE -ne 0) { throw "Disposable PostgreSQL $Description query failed (exit $LASTEXITCODE)." }
  return $result
}

function Assert-DisposableSchema {
  param([string]$Container)

  $identity = Invoke-DisposablePsql $Container 'identity' "SELECT current_database(), current_user, current_setting('server_version_num')::int / 10000"
  if ($identity -cne 'novo_test|novo_qa|17') { throw 'Unexpected disposable PostgreSQL identity or version.' }

  $root = 'apps/api/prisma/migrations'
  $names = @(git ls-tree -d --name-only "HEAD:$root")
  if ($LASTEXITCODE -ne 0 -or $names.Count -ne 11) { throw 'Baseline must contain migrations 001–011.' }
  $applied = @(Invoke-DisposablePsql $Container 'migration history' @'
SELECT migration_name, checksum, (finished_at IS NOT NULL AND rolled_back_at IS NULL)::int
FROM public."_prisma_migrations"
ORDER BY migration_name
'@)
  if ($applied.Count -ne $names.Count) { throw 'Unexpected migration history size.' }
  for ($index = 0; $index -lt $names.Count; $index++) {
    $name = $names[$index]
    $sequence = '{0:D4}' -f ($index + 1)
    $fields = $applied[$index] -csplit '\|'
    if ($name -cnotmatch "^[0-9]{8}${sequence}_" -or $fields.Count -ne 3 -or
        $fields[0] -cne $name -or $fields[1] -cnotmatch '^[0-9a-f]{64}$' -or $fields[2] -cne '1') {
      throw "Migration missing, unexpected, failed or rolled back at sequence $sequence."
    }

    # Prisma can record the checksum with the checkout's line endings.
    $sqlPath = "$root/$name/migration.sql"
    $blob = git rev-parse --verify "HEAD:$sqlPath"
    if ($LASTEXITCODE -ne 0) { throw "Missing migration source in HEAD for $name." }
    $worktreeBlob = git hash-object -- $sqlPath
    if ($LASTEXITCODE -ne 0 -or $worktreeBlob -cne $blob) { throw "Migration source does not match HEAD for $name." }
    $rawHash = (Get-FileHash -LiteralPath $sqlPath -Algorithm SHA256).Hash
    $lf = [IO.File]::ReadAllText((Join-Path (Get-Location) $sqlPath)).Replace("`r`n", "`n")
    $lfHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($lf)))
    $crlfHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($lf.Replace("`n", "`r`n"))))
    if ($fields[1] -notin @($rawHash, $lfHash, $crlfHash)) { throw "Migration checksum mismatch for $name." }
  }

  $indexes = Invoke-DisposablePsql $Container 'Shuttle partial indexes' "SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'ShuttleSubscription' AND indexname IN ('ShuttleSubscription_active_member_unique_idx', 'ShuttleSubscription_active_student_unique_idx') AND indexdef ILIKE 'CREATE UNIQUE INDEX%' AND indexdef LIKE '% WHERE %'"
  if ($indexes -cne '2') { throw 'Expected both ShuttleSubscription partial unique indexes.' }
  $financialGuards = Invoke-DisposablePsql $Container 'Shuttle financial guards' @'
SELECT
  (SELECT count(*) FROM pg_trigger
   WHERE NOT tgisinternal AND tgenabled IN ('O', 'A') AND (tgrelid, tgname) IN (
     ('public."Invoice"'::regclass, 'Invoice_shuttle_tenant_integrity_trigger'),
     ('public."Payment"'::regclass, 'Payment_invoice_tenant_integrity_trigger'),
     ('public."ShuttleSettlement"'::regclass, 'ShuttleSettlement_tenant_integrity_trigger'),
     ('public."ShuttleSettlementPayment"'::regclass, 'ShuttleSettlementPayment_tenant_integrity_trigger'),
     ('public."ShuttleSubscription"'::regclass, 'ShuttleSubscription_tenant_reparenting_trigger'),
     ('public."ShuttleBillingPeriod"'::regclass, 'ShuttleBillingPeriod_lifecycle_trigger'))),
  (SELECT count(*) FROM pg_constraint WHERE convalidated AND (conrelid, conname) IN (
     ('public."Invoice"'::regclass, 'Invoice_shuttle_snapshot_check'),
     ('public."ShuttleSettlement"'::regclass, 'ShuttleSettlement_amount_total_check'))),
  (SELECT count(*) FROM pg_index
   WHERE indrelid = 'public."ShuttleSettlementPayment"'::regclass AND indisunique AND indisvalid
     AND indexrelid = 'public."ShuttleSettlementPayment_paymentId_key"'::regclass)
'@
  if ($financialGuards -cne '6|2|1') { throw 'Expected the Shuttle financial integrity triggers, constraints and allocation index.' }
}
