// Sending bytes to a Windows printer as a RAW job, the way a dot-matrix printer takes ESC/P: the
// spooler passes them to the port untouched, with no driver rendering in between. Node has no
// spooler API and a native module would need a build per Electron, so a short PowerShell script
// calls winspool.drv itself. It also watches a page Chromium printed, whose job Windows holds just the
// same until the printer takes it. Plain Node (no Electron) so it can be tested on a Windows machine alone.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Why a job is not known to be printed: no such printer here, Windows refused it, or it is in the
 * queue and the printer has not taken it yet (off, out of paper, slow), where it stays and prints
 * once the printer can.
 */
export type RawPrintProblem = 'printerMissing' | 'failed' | 'waiting';

export type RawPrintResult =
  { readonly ok: true } | { readonly ok: false; readonly problem: RawPrintProblem };

// ERROR_INVALID_PRINTER_NAME: the printer was removed, renamed, or never installed on this PC.
const INVALID_PRINTER_NAME = 1801;
// Compiling the helper takes a second or two on a slow PC; a spooler that hangs past this is stuck.
const TIMEOUT_MS = 60_000;
/** How long a queued job is watched for the printer to take it: a slip takes a second or two. */
const WATCH_MS = 10_000;
/** A page is drawn by the driver and warms up a laser first, so it may take longer. */
const PAGE_WATCH_MS = 20_000;
/** The script's exit code for a job still in the queue after that; no Win32 error has this number. */
const STILL_WAITING = 250;
/** What the script prints once Windows holds the whole job, before it watches it. */
const QUEUED = 'queued';

// The names and the file arrive in environment variables, never inside the script text, so a printer
// or job name cannot change what runs. Exit code: 0 once the
// job left the queue, STILL_WAITING when it did not in time, else the Win32 error that stopped it.
// JOB_INFO_1 is a DWORD, six string pointers, then the status, so with the DWORD padded to a pointer
// the status is seven pointers in. A job GetJob no longer finds was handed over, and so was one
// marked PRINTED (0x80) or COMPLETE (0x1000), which a printer set to keep its documents leaves there.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BolusiRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DocInfo {
    [MarshalAs(UnmanagedType.LPWStr)] public string DocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string OutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string DataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool ClosePrinter(IntPtr printer);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern int StartDocPrinter(IntPtr printer, int level, [In] DocInfo doc);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndDocPrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool StartPagePrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndPagePrinter(IntPtr printer);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool WritePrinter(IntPtr printer, byte[] bytes, int count, out int written);
  [DllImport("winspool.drv", EntryPoint = "GetJobW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetJob(IntPtr printer, int job, int level, IntPtr info, int size, out int needed);
  [DllImport("winspool.drv", EntryPoint = "SetJobW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool SetJob(IntPtr printer, int job, int level, IntPtr info, int command);

  [StructLayout(LayoutKind.Sequential)]
  struct JobInfo {
    public int Id;
    public IntPtr Printer, Machine, User, Document, DataType, StatusText;
    public int Status, Priority, Position, TotalPages, PagesPrinted;
    public int Year, Day, Minute, Millisecond; // a SYSTEMTIME, two WORDs in each
  }
  [DllImport("winspool.drv", EntryPoint = "EnumJobsW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool EnumJobs(IntPtr printer, int first, int count, int level, IntPtr info, int size, out int needed, out int returned);

  [StructLayout(LayoutKind.Sequential)]
  struct DriverInfo {
    public int Version;
    public IntPtr Name, Environment, Path, DataFile, ConfigFile, HelpFile, DependentFiles, Monitor, DefaultDataType, PreviousNames;
    public int DateLow, DateHigh;
    public long DriverVersion;
    public IntPtr Maker, Url, HardwareId, Provider, PrintProcessor, VendorSetup, ColorProfiles, InfPath;
    public int Attributes;
  }
  [DllImport("winspool.drv", EntryPoint = "GetPrinterDriverW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetPrinterDriver(IntPtr printer, string environment, int level, IntPtr info, int size, out int needed);

  // The drivers Windows finds by itself for a new printer (v4) draw with XPS, and take a RAW job
  // without a word and print nothing: XPS_PASS is what hands their printer the bytes.
  static string DataType(IntPtr printer) {
    int needed = 0;
    GetPrinterDriver(printer, null, 8, IntPtr.Zero, 0, out needed);
    if (needed == 0) return "RAW";
    IntPtr info = Marshal.AllocHGlobal(needed);
    try {
      if (!GetPrinterDriver(printer, null, 8, info, needed, out needed)) return "RAW";
      DriverInfo driver = (DriverInfo)Marshal.PtrToStructure(info, typeof(DriverInfo));
      return (driver.Attributes & 2) == 0 ? "RAW" : "XPS_PASS"; // PRINTER_DRIVER_XPS
    } finally {
      Marshal.FreeHGlobal(info);
    }
  }

  static int Find(IntPtr printer, string mark) {
    int needed = 0;
    int returned = 0;
    EnumJobs(printer, 0, 1000, 1, IntPtr.Zero, 0, out needed, out returned);
    if (needed == 0) return 0;
    IntPtr jobs = Marshal.AllocHGlobal(needed);
    try {
      if (!EnumJobs(printer, 0, 1000, 1, jobs, needed, out needed, out returned)) return -1;
      for (int i = 0; i < returned; i++) {
        JobInfo job = (JobInfo)Marshal.PtrToStructure(new IntPtr(jobs.ToInt64() + (long)i * Marshal.SizeOf(typeof(JobInfo))), typeof(JobInfo));
        string document = Marshal.PtrToStringUni(job.Document);
        if (document != null && document.Contains(mark)) return job.Id;
      }
      return 0;
    } finally {
      Marshal.FreeHGlobal(jobs);
    }
  }

  // A job no longer in the queue was handed over.
  public static int WatchMarked(string name, string mark, int milliseconds) {
    IntPtr printer;
    if (!OpenPrinter(name, out printer, IntPtr.Zero)) return Marshal.GetLastWin32Error();
    try {
      // A job added between the two reads makes the first count too small: read again.
      int id = -1;
      for (int tries = 0; id == -1 && tries < 10; tries++) id = Find(printer, mark);
      return id == 0 ? 0 : id == -1 ? ${String(STILL_WAITING)} : Watch(printer, id, milliseconds, true);
    } finally {
      ClosePrinter(printer);
    }
  }

  static bool Waiting(IntPtr printer, int job) {
    int needed = 0;
    GetJob(printer, job, 1, IntPtr.Zero, 0, out needed);
    if (needed == 0) return false;
    IntPtr info = Marshal.AllocHGlobal(needed);
    try {
      if (!GetJob(printer, job, 1, info, needed, out needed)) return false;
      return (Marshal.ReadInt32(info, 7 * IntPtr.Size) & 0x1080) == 0;
    } finally {
      Marshal.FreeHGlobal(info);
    }
  }

  static int Watch(IntPtr printer, int job, int milliseconds, bool keep) {
    System.Diagnostics.Stopwatch watched = System.Diagnostics.Stopwatch.StartNew();
    while (Waiting(printer, job)) {
      if (watched.ElapsedMilliseconds >= milliseconds) {
        if (!keep) SetJob(printer, job, 0, IntPtr.Zero, 5); // JOB_CONTROL_DELETE
        return ${String(STILL_WAITING)};
      }
      System.Threading.Thread.Sleep(200);
    }
    return 0;
  }

  public static int Send(string name, string job, byte[] bytes, int milliseconds, bool keep) {
    IntPtr printer;
    if (!OpenPrinter(name, out printer, IntPtr.Zero)) return Marshal.GetLastWin32Error();
    try {
      DocInfo doc = new DocInfo();
      doc.DocName = job;
      doc.DataType = DataType(printer);
      int id = StartDocPrinter(printer, 1, doc);
      if (id == 0) return Marshal.GetLastWin32Error();
      try {
        if (!StartPagePrinter(printer)) return Marshal.GetLastWin32Error();
        int written;
        bool sent = WritePrinter(printer, bytes, bytes.Length, out written);
        int error = sent ? 0 : Marshal.GetLastWin32Error();
        EndPagePrinter(printer);
        if (!sent) return error;
        if (written != bytes.Length) return 29; // ERROR_WRITE_FAULT
      } finally {
        EndDocPrinter(printer);
      }
      Console.WriteLine("${QUEUED}");
      return Watch(printer, id, milliseconds, keep);
    } finally {
      ClosePrinter(printer);
    }
  }
}
'@
if ($env:BOLUSI_WATCH_MARK) {
  exit ([BolusiRawPrinter]::WatchMarked($env:BOLUSI_RAW_PRINTER, $env:BOLUSI_WATCH_MARK, [int]$env:BOLUSI_RAW_WATCH_MS))
}
$bytes = [System.IO.File]::ReadAllBytes($env:BOLUSI_RAW_FILE)
exit ([BolusiRawPrinter]::Send($env:BOLUSI_RAW_PRINTER, $env:BOLUSI_RAW_JOB, $bytes, [int]$env:BOLUSI_RAW_WATCH_MS, ($env:BOLUSI_RAW_KEEP -eq '1')))
`;

// -EncodedCommand takes the script whole (UTF-16LE, base64); piping it to stdin runs it line by line.
const ENCODED_SCRIPT = Buffer.from(SCRIPT, 'utf16le').toString('base64');

export interface RawPrintOptions {
  /** Where PowerShell is; tests point it elsewhere. */
  readonly powershell?: string;
  readonly timeoutMs?: number;
  readonly watchMs?: number;
  /** False takes a job the printer did not take in time off the queue again: it failed. */
  readonly keepWaiting?: boolean;
}

/** The script's exit code, null when it did not end by itself, and whether the job was queued. */
interface ScriptEnd {
  readonly code: number | null;
  readonly queued: boolean;
}

function runScript(env: NodeJS.ProcessEnv, options: RawPrintOptions): Promise<ScriptEnd> {
  return new Promise((resolve) => {
    const child = spawn(
      options.powershell ?? 'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        ENCODED_SCRIPT,
      ],
      { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < 100) stdout += chunk;
    });
    const end = (code: number | null): void => resolve({ code, queued: stdout.includes(QUEUED) });
    // A stuck spooler call is given up on at once, whatever is still holding its output open.
    const timer = setTimeout(() => {
      child.kill();
      end(null);
    }, options.timeoutMs ?? TIMEOUT_MS);
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < 4000) stderr += chunk;
    });
    child.on('error', () => {
      clearTimeout(timer);
      end(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && stderr !== '') console.warn('raw print:', stderr.trim());
      end(code);
    });
  });
}

/**
 * Spool `bytes` to the named printer as one RAW job. Resolves once the printer has taken it, or
 * after `WATCH_MS` with it still in the queue. */
export async function sendRaw(
  printer: string,
  bytes: Uint8Array,
  jobName: string,
  options: RawPrintOptions = {},
): Promise<RawPrintResult> {
  const dir = await mkdtemp(join(tmpdir(), 'bolusi-print-'));
  try {
    const file = join(dir, 'job.prn');
    await writeFile(file, bytes);
    const keep = options.keepWaiting !== false;
    const { code, queued } = await runScript(
      {
        BOLUSI_RAW_PRINTER: printer,
        BOLUSI_RAW_JOB: jobName,
        BOLUSI_RAW_FILE: file,
        BOLUSI_RAW_WATCH_MS: String(options.watchMs ?? WATCH_MS),
        BOLUSI_RAW_KEEP: keep ? '1' : '0',
      },
      options,
    );
    if (code === 0) return { ok: true };
    // Windows holds the job, though the script was cut off or stopped watching: never a failure to
    // press Cetak again for, which would print it twice.
    if (queued && keep) return { ok: false, problem: 'waiting' };
    return { ok: false, problem: code === INVALID_PRINTER_NAME ? 'printerMissing' : 'failed' };
  } finally {
    // A killed PowerShell may still hold the file on Windows; the temp folder is cleaned up later.
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Whether the printer took a page Windows already holds, found in its queue by `mark`, a part of
 * its document name. A page not known to be taken waits: pressing Cetak again would print it twice.
 */
export async function watchPage(
  printer: string,
  mark: string,
  options: RawPrintOptions = {},
): Promise<RawPrintResult> {
  const { code } = await runScript(
    {
      BOLUSI_RAW_PRINTER: printer,
      BOLUSI_WATCH_MARK: mark,
      BOLUSI_RAW_WATCH_MS: String(options.watchMs ?? PAGE_WATCH_MS),
    },
    options,
  );
  return code === 0 ? { ok: true } : { ok: false, problem: 'waiting' };
}
