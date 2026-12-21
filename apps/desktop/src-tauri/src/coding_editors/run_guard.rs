//! Starts `node.exe` with a fixed list of arguments, and nothing else. No shell and no console window. Its
//! environment is small and leaves out NODE_OPTIONS, so a preload can't run. A job object ends the whole tree
//! at the time limit or when Clotr quits, and only the first 64 KB of each output stream is kept.
//!
//! Every call blocks, so callers run it off the window's thread.

use std::ffi::{c_void, OsStr, OsString};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::Duration;
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, SetHandleInformation, HANDLE, HANDLE_FLAGS, HANDLE_FLAG_INHERIT, WAIT_OBJECT_0,
};
use windows::Win32::Security::SECURITY_ATTRIBUTES;
use windows::Win32::Storage::FileSystem::ReadFile;
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
    TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, GetExitCodeProcess, InitializeProcThreadAttributeList, ResumeThread,
    UpdateProcThreadAttribute, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT,
    EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION,
    PROC_THREAD_ATTRIBUTE_DESKTOP_APP_POLICY, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, STARTF_USESTDHANDLES, STARTUPINFOEXW,
};

// ---------- Limits ----------

/// `node --version`.
pub const VERSION_LIMIT: Duration = Duration::from_secs(5);
/// Guard's setup, remove and status.
pub const GUARD_LIMIT: Duration = Duration::from_secs(15);
/// What's kept of each of stdout and stderr. The rest is read and dropped, so the child never blocks on a
/// full pipe.
pub const OUTPUT_CAP: usize = 64 * 1024;

/// The only names the child's environment carries over.
const KEPT_VARIABLES: &[&str] = &["SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP"];

// ---------- What a run gives back ----------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Finished {
    /// `None` when the run hit its limit and was ended.
    pub exit_code: Option<u32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RunError {
    /// The program isn't an absolute path to a file named node.exe.
    NotNode,
    /// Windows couldn't start it. Holds the error code only.
    CouldNotStart(String),
}

/// Who the child is and what it sees. `home` is its working folder and its USERPROFILE.
#[derive(Clone, Debug)]
pub struct Child<'a> {
    pub node: &'a Path,
    pub args: &'a [&'a OsStr],
    pub home: &'a Path,
    /// PATH's allowed folders, already filtered by `absolute_path_folders`.
    pub path_folders: &'a [PathBuf],
    pub limit: Duration,
    /// APPDATA and LOCALAPPDATA for the child, or `None` to pass on Clotr's own. Only a dk check points them
    /// at a fixture home.
    pub app_folders: Option<(&'a Path, &'a Path)>,
}

// ---------- The small environment ----------

/// The child's environment as name and value pairs, sorted the way Windows wants a block sorted.
pub fn small_environment(child: &Child) -> Vec<(OsString, OsString)> {
    let mut given = vec![("USERPROFILE", child.home)];
    if let Some((app_data, local_app_data)) = child.app_folders {
        given.extend([("APPDATA", app_data), ("LOCALAPPDATA", local_app_data)]);
    }
    let mut pairs: Vec<(OsString, OsString)> = KEPT_VARIABLES
        .iter()
        .filter(|name| !given.iter().any(|(given_name, _)| given_name == *name))
        .filter_map(|name| std::env::var_os(name).map(|value| (OsString::from(name), value)))
        .collect();
    for (name, folder) in given {
        pairs.push((name.into(), folder.as_os_str().to_owned()));
    }
    let path = std::env::join_paths(child.path_folders).unwrap_or_default();
    pairs.push(("PATH".into(), path));
    pairs.sort_by_key(|(name, _)| name.to_string_lossy().to_uppercase());
    pairs
}

fn environment_block(pairs: &[(OsString, OsString)]) -> Vec<u16> {
    let mut block = Vec::new();
    for (name, value) in pairs {
        block.extend(name.encode_wide());
        block.push(u16::from(b'='));
        block.extend(value.encode_wide());
        block.push(0);
    }
    block.push(0);
    block
}

// ---------- The command line ----------

/// One argument quoted the way the C runtime reads it back: backslashes before a quote are doubled.
fn quote_argument(argument: &OsStr) -> Vec<u16> {
    let wide: Vec<u16> = argument.encode_wide().collect();
    let needs_quotes = wide.is_empty() || wide.iter().any(|&c| c == 32 || c == 9 || c == 34);
    if !needs_quotes {
        return wide;
    }
    let mut out = vec![34u16];
    let mut backslashes = 0;
    for &c in &wide {
        if c == 92 {
            backslashes += 1;
            continue;
        }
        let doubled = if c == 34 { backslashes * 2 + 1 } else { backslashes };
        out.extend(std::iter::repeat_n(92u16, doubled));
        backslashes = 0;
        out.push(c);
    }
    out.extend(std::iter::repeat_n(92u16, backslashes * 2));
    out.push(34);
    out
}

fn command_line(node: &Path, args: &[&OsStr]) -> Vec<u16> {
    let mut line = quote_argument(node.as_os_str());
    for argument in args {
        line.push(32);
        line.extend(quote_argument(argument));
    }
    line.push(0);
    line
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

/// Only an absolute path to a file named node.exe is ever started, so no blocked program can slip in.
pub fn is_node_program(program: &Path) -> bool {
    let named_node = program.file_name().is_some_and(|name| name.eq_ignore_ascii_case("node.exe"));
    named_node && program.is_absolute() && program.is_file()
}

// ---------- Handles ----------

/// Closes the handle when dropped, so every early return cleans up.
struct Owned(HANDLE);

impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_invalid() && !self.0 .0.is_null() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

/// A pipe whose `child_end` the child inherits and whose other end stays with Clotr.
fn pipe(child_reads: bool) -> windows::core::Result<(Owned, Owned)> {
    let inheritable = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: std::ptr::null_mut(),
        bInheritHandle: true.into(),
    };
    let mut read = HANDLE::default();
    let mut write = HANDLE::default();
    unsafe { CreatePipe(&mut read, &mut write, Some(&inheritable), 0)? };
    let (child_end, own_end) = if child_reads { (read, write) } else { (write, read) };
    unsafe { SetHandleInformation(own_end, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))? };
    Ok((Owned(child_end), Owned(own_end)))
}

/// Reads a pipe to its end on its own thread, keeping the first `OUTPUT_CAP` bytes.
fn read_capped(handle: Owned) -> std::thread::JoinHandle<Vec<u8>> {
    let raw = handle.0 .0 as usize;
    std::mem::forget(handle);
    std::thread::spawn(move || {
        let handle = Owned(HANDLE(raw as *mut c_void));
        let mut kept = Vec::new();
        let mut buffer = [0u8; 8192];
        loop {
            let mut read = 0u32;
            let ok = unsafe { ReadFile(handle.0, Some(&mut buffer), Some(&mut read), None) };
            if ok.is_err() || read == 0 {
                break;
            }
            let room = OUTPUT_CAP.saturating_sub(kept.len());
            kept.extend_from_slice(&buffer[..(read as usize).min(room)]);
        }
        kept
    })
}

// ---------- The job ----------

fn kill_on_close_job() -> windows::core::Result<Owned> {
    let job = Owned(unsafe { CreateJobObjectW(None, PCWSTR::null())? });
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    unsafe {
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const c_void,
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )?
    };
    Ok(job)
}

// ---------- The attribute list ----------

/// The handles and any desktop policy the process needs. Freed on drop.
struct Attributes {
    _memory: Vec<u8>,
    list: LPPROC_THREAD_ATTRIBUTE_LIST,
}

impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.list) };
    }
}

fn attributes(inherited: &[HANDLE], desktop_app_policy: Option<&u32>) -> windows::core::Result<Attributes> {
    let count = if desktop_app_policy.is_some() { 2 } else { 1 };
    let mut size = 0usize;
    unsafe {
        // The first call only reports the size it needs, so its error is expected.
        let _ = InitializeProcThreadAttributeList(None, count, None, &mut size);
    }
    let mut memory = vec![0u8; size];
    let list = LPPROC_THREAD_ATTRIBUTE_LIST(memory.as_mut_ptr().cast());
    unsafe { InitializeProcThreadAttributeList(Some(list), count, None, &mut size)? };
    let attributes = Attributes { _memory: memory, list };
    unsafe {
        UpdateProcThreadAttribute(
            list,
            0,
            PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
            Some(inherited.as_ptr().cast()),
            size_of_val(inherited),
            None,
            None,
        )?;
        if let Some(policy) = desktop_app_policy {
            UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_DESKTOP_APP_POLICY as usize,
                Some((policy as *const u32).cast()),
                size_of::<u32>(),
                None,
                None,
            )?;
        }
    }
    Ok(attributes)
}

// ---------- One run ----------

fn start_error(error: windows::core::Error) -> RunError {
    RunError::CouldNotStart(format!("{:#010x}", error.code().0))
}

/// Runs node with these arguments and waits up to the limit. At the limit the job ends the whole tree.
pub fn run(child: &Child) -> Result<Finished, RunError> {
    run_child(child, None)
}

fn run_child(child: &Child, desktop_app_policy: Option<u32>) -> Result<Finished, RunError> {
    if !is_node_program(child.node) {
        return Err(RunError::NotNode);
    }
    let job = kill_on_close_job().map_err(start_error)?;
    let (stdin_child, stdin_own) = pipe(true).map_err(start_error)?;
    let (stdout_child, stdout_own) = pipe(false).map_err(start_error)?;
    let (stderr_child, stderr_own) = pipe(false).map_err(start_error)?;
    // Nothing is ever written to the child, so its stdin ends at once.
    drop(stdin_own);

    let inherited = [stdin_child.0, stdout_child.0, stderr_child.0];
    let attributes = attributes(&inherited, desktop_app_policy.as_ref()).map_err(start_error)?;

    let mut startup = STARTUPINFOEXW::default();
    startup.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = stdin_child.0;
    startup.StartupInfo.hStdOutput = stdout_child.0;
    startup.StartupInfo.hStdError = stderr_child.0;
    startup.lpAttributeList = attributes.list;

    let program = wide(child.node);
    let mut line = command_line(child.node, child.args);
    let folder = wide(child.home);
    let environment = environment_block(&small_environment(child));
    // Suspended until it's in the job, so nothing it starts can get out first.
    let flags = CREATE_NO_WINDOW | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT;
    let mut process = PROCESS_INFORMATION::default();
    unsafe {
        CreateProcessW(
            PCWSTR(program.as_ptr()),
            Some(PWSTR(line.as_mut_ptr())),
            None,
            None,
            true,
            flags,
            Some(environment.as_ptr().cast()),
            PCWSTR(folder.as_ptr()),
            &startup.StartupInfo,
            &mut process,
        )
        .map_err(start_error)?
    };
    let process_handle = Owned(process.hProcess);
    let thread_handle = Owned(process.hThread);
    // The child holds its own copies now. Clotr's must close, or the reads below never see the end.
    drop((stdin_child, stdout_child, stderr_child));
    drop(attributes);

    if let Err(error) = unsafe { AssignProcessToJobObject(job.0, process_handle.0) } {
        unsafe {
            let _ = windows::Win32::System::Threading::TerminateProcess(process_handle.0, 1);
        }
        return Err(start_error(error));
    }
    unsafe { ResumeThread(thread_handle.0) };
    drop(thread_handle);

    let stdout = read_capped(stdout_own);
    let stderr = read_capped(stderr_own);
    let limit_ms = u32::try_from(child.limit.as_millis()).unwrap_or(u32::MAX);
    let finished_in_time = unsafe { WaitForSingleObject(process_handle.0, limit_ms) } == WAIT_OBJECT_0;
    if !finished_in_time {
        unsafe {
            let _ = TerminateJobObject(job.0, 1);
        }
    }
    // Ending the job also ends any grandchild still holding a pipe open.
    drop(job);
    let exit_code = finished_in_time.then(|| {
        let mut code = 0u32;
        unsafe {
            let _ = GetExitCodeProcess(process_handle.0, &mut code);
        }
        code
    });
    let text = |bytes: Vec<u8>| String::from_utf8_lossy(&bytes).into_owned();
    Ok(Finished {
        exit_code,
        stdout: text(stdout.join().unwrap_or_default()),
        stderr: text(stderr.join().unwrap_or_default()),
        timed_out: !finished_in_time,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    const PROBE_BREAKAWAY_POLICY: u32 = 0x01;

    // ---------- A stand-in node ----------

    // This test program, copied as node.exe, runs one of the ignored helpers below when asked by name.
    fn fake_node(name: &str) -> (PathBuf, PathBuf) {
        let folder = std::env::temp_dir().join(format!("clotr-fake-node-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let node = folder.join("node.exe");
        std::fs::copy(std::env::current_exe().unwrap(), &node).unwrap();
        (folder, node)
    }

    fn helper_args(helper: &str) -> Vec<OsString> {
        let name = format!("coding_editors::run_guard::tests::{helper}");
        ["--exact", &name, "--ignored", "--nocapture", "--test-threads=1"].map(OsString::from).to_vec()
    }

    fn run_helper(node: &Path, home: &Path, helper: &str, limit: Duration) -> Result<Finished, RunError> {
        let args = helper_args(helper);
        let args: Vec<&OsStr> = args.iter().map(OsString::as_os_str).collect();
        let app_folders = None;
        run(&Child { node, args: &args, home, path_folders: &[], limit, app_folders })
    }

    #[test]
    #[ignore = "a helper the tests below start as a stand-in node; it never ends by itself"]
    fn helper_never_exits() {
        println!("started");
        std::thread::sleep(Duration::from_secs(600));
    }

    #[test]
    #[ignore = "a helper the tests below start as a stand-in node"]
    fn helper_prints_a_lot() {
        let line = "x".repeat(1023);
        for _ in 0..200 {
            println!("{line}");
        }
    }

    #[test]
    #[ignore = "a helper the tests below start as a stand-in node"]
    fn helper_prints_its_environment() {
        // libtest writes its own "test ... " header on the same line, so each line of ours starts on a new one.
        println!();
        for (name, setting) in std::env::vars_os() {
            println!("env:{}={}", name.to_string_lossy(), setting.to_string_lossy());
        }
        println!("cwd:{}", std::env::current_dir().unwrap().display());
    }

    // ---------- Runs ----------

    #[test]
    fn a_node_that_never_exits_is_ended_at_the_limit() {
        let (folder, node) = fake_node("hang");
        let started = Instant::now();
        let finished = run_helper(&node, &folder, "helper_never_exits", Duration::from_secs(2)).unwrap();
        let took = started.elapsed();
        assert!(finished.timed_out);
        assert_eq!(finished.exit_code, None);
        assert!(took >= Duration::from_secs(2) && took < Duration::from_secs(10), "{took:?}");
        // The file is free again only once every process running it has ended.
        let mut removed = false;
        for _ in 0..50 {
            if std::fs::remove_dir_all(&folder).is_ok() {
                removed = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(removed, "the stand-in node is still running after the limit");
    }

    #[test]
    fn output_past_the_cap_is_dropped_and_the_run_still_ends() {
        let (folder, node) = fake_node("loud");
        let finished = run_helper(&node, &folder, "helper_prints_a_lot", GUARD_LIMIT).unwrap();
        assert!(!finished.timed_out);
        assert_eq!(finished.exit_code, Some(0));
        assert_eq!(finished.stdout.len(), OUTPUT_CAP);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn the_child_gets_the_small_environment_and_starts_in_home() {
        let (folder, node) = fake_node("env");
        // No other test reads this name, so setting it here can't change another test.
        std::env::set_var("NODE_OPTIONS", "--require=made-up-preload.js");
        let finished = run_helper(&node, &folder, "helper_prints_its_environment", GUARD_LIMIT).unwrap();
        std::env::remove_var("NODE_OPTIONS");
        let variables: Vec<&str> = finished.stdout.lines().filter_map(|line| line.strip_prefix("env:")).collect();
        let names: Vec<String> = variables
            .iter()
            .filter_map(|variable| variable.split_once('=').map(|(name, _)| name.to_uppercase()))
            .collect();
        assert!(!names.is_empty(), "{}", finished.stdout);
        for name in &names {
            let kept = KEPT_VARIABLES.iter().any(|kept| kept.eq_ignore_ascii_case(name)) || name == "PATH";
            assert!(kept, "the child saw {name}");
        }
        assert!(!names.contains(&"NODE_OPTIONS".to_string()));
        let home_line = format!("USERPROFILE={}", folder.display());
        assert!(variables.iter().any(|variable| variable.eq_ignore_ascii_case(&home_line)));
        let cwd = finished.stdout.lines().find_map(|line| line.strip_prefix("cwd:")).unwrap();
        assert!(Path::new(cwd).ends_with(folder.file_name().unwrap()), "{cwd}");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_fixture_home_gives_the_child_its_own_appdata_once() {
        let home = Path::new(r"C:\made\home");
        let roaming = Path::new(r"C:\made\roaming");
        let local = Path::new(r"C:\made\local");
        let child = Child {
            node: Path::new(r"C:\made\node.exe"),
            args: &[],
            home,
            path_folders: &[],
            limit: VERSION_LIMIT,
            app_folders: Some((roaming, local)),
        };
        let pairs = small_environment(&child);
        for (name, value) in [("USERPROFILE", home), ("APPDATA", roaming), ("LOCALAPPDATA", local)] {
            let values: Vec<_> = pairs.iter().filter(|(pair_name, _)| pair_name == name).collect();
            assert_eq!(values.len(), 1, "{name}");
            assert_eq!(values[0].1, value.as_os_str(), "{name}");
        }
    }

    #[test]
    fn only_node_exe_is_ever_started() {
        let folder = std::env::temp_dir().join(format!("clotr-not-node-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for name in ["cmd.exe", "powershell.exe", "clotr-guard.cmd", "node.cmd", "node.exe.cmd"] {
            let program = folder.join(name);
            std::fs::write(&program, b"made up").unwrap();
            let child = Child {
                node: &program,
                args: &[],
                home: &folder,
                path_folders: &[],
                limit: VERSION_LIMIT,
                app_folders: None,
            };
            assert_eq!(run(&child), Err(RunError::NotNode), "{name}");
        }
        assert!(!is_node_program(Path::new("node.exe")), "a relative node.exe");
        let _ = std::fs::remove_dir_all(&folder);
    }

    // ---------- Quoting ----------

    fn quoted(text: &str) -> String {
        String::from_utf16(&quote_argument(OsStr::new(text))).unwrap()
    }

    #[test]
    fn arguments_are_quoted_as_the_c_runtime_reads_them() {
        assert_eq!(quoted("status"), "status");
        assert_eq!(quoted(r"C:\Program Files\nodejs\node.exe"), r#""C:\Program Files\nodejs\node.exe""#);
        assert_eq!(quoted(""), r#""""#);
        assert_eq!(quoted(r"C:\a b\"), r#""C:\a b\\""#);
        assert_eq!(quoted(r#"say "hi""#), r#""say \"hi\"""#);
    }

    // ---------- The MSIX probe ----------

    /// The folder under the real %APPDATA% that msix-editor-check.ps1 makes and removes.
    const PROBE_FOLDER: &str = "Clotr-editor-probe";

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFullName(length: *mut u32, name: *mut u16) -> i32;
    }

    /// The package this process runs in, or `None` outside one.
    fn package_full_name() -> Option<String> {
        let mut name = [0u16; 256];
        let mut length = name.len() as u32;
        // SAFETY: `length` holds the buffer's size in UTF-16 units, as the function asks.
        let status = unsafe { GetCurrentPackageFullName(&mut length, name.as_mut_ptr()) };
        if status != 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&name[..length.saturating_sub(1) as usize]))
    }

    /// Writes from inside an installed package. msix-editor-check.ps1 packs this test program, starts it
    /// through the package's alias, then looks from outside where each write landed. It writes a new file
    /// in a folder the script made, adds a line to a file the script made, and makes a new folder with a
    /// file in it. It does that three ways: itself, through node, and through node with the probe's policy flag.
    #[test]
    #[ignore = "run only by msix-editor-check.ps1, from an installed package"]
    fn msix_probe_writes() {
        let app_data = PathBuf::from(std::env::var_os("APPDATA").expect("APPDATA"));
        let home = PathBuf::from(std::env::var_os("USERPROFILE").expect("USERPROFILE"));
        let folder = app_data.join(PROBE_FOLDER);
        println!();
        // Without package identity the writes below prove nothing, so the probe says which it has.
        println!("probe:package={}", package_full_name().unwrap_or_else(|| "none".into()));

        // A read of a file made outside the package, before anything here writes.
        let seen = std::fs::read_to_string(folder.join("existing-self.txt")).unwrap_or_default();
        println!("probe:read-existing={}", seen.trim());

        std::fs::write(folder.join("new-self.txt"), "self").unwrap();
        let fresh = app_data.join(format!("{PROBE_FOLDER}-self"));
        std::fs::create_dir_all(&fresh).unwrap();
        std::fs::write(fresh.join("new.txt"), "self").unwrap();
        let mut existing = std::fs::OpenOptions::new().append(true).open(folder.join("existing-self.txt")).unwrap();
        std::io::Write::write_all(&mut existing, b"self\n").unwrap();
        drop(existing);
        println!("probe:self=written");

        let path_folders =
            super::super::find_node_and_guard::absolute_path_folders(&std::env::var_os("PATH").unwrap_or_default());
        let node = super::super::find_node_and_guard::find_node(&path_folders).expect("node.exe on PATH");
        let script = "const fs=require('fs');fs.writeFileSync(process.argv[1],'node');\
                      fs.appendFileSync(process.argv[2],'node\\n');\
                      fs.mkdirSync(process.argv[3]);fs.writeFileSync(process.argv[3]+'/new.txt','node')";
        for (case, policy) in [("node", None), ("breakaway", Some(PROBE_BREAKAWAY_POLICY))] {
            let new_file = folder.join(format!("new-{case}.txt"));
            let existing_file = folder.join(format!("existing-{case}.txt"));
            let fresh = app_data.join(format!("{PROBE_FOLDER}-{case}"));
            let args = [
                OsStr::new("-e"),
                OsStr::new(script),
                new_file.as_os_str(),
                existing_file.as_os_str(),
                fresh.as_os_str(),
            ];
            let child = Child {
                node: &node,
                args: &args,
                home: &home,
                path_folders: &path_folders,
                limit: GUARD_LIMIT,
                app_folders: None,
            };
            match run_child(&child, policy) {
                Ok(finished) => println!("probe:{case}=exit {:?} {}", finished.exit_code, finished.stderr.trim()),
                Err(error) => println!("probe:{case}=could not start {error:?}"),
            }
        }
    }
}
